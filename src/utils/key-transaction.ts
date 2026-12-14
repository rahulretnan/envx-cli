import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs-extra';
import path from 'path';

interface Entry {
  path: string;
  before: string | null;
  after: string;
}
interface Journal {
  entries: Entry[];
  committed: boolean;
}

export async function fingerprint(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

async function inspect(file: string): Promise<import('fs').Stats | null> {
  const stat = await fs.lstat(file).catch((error: { code?: string }) => {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  });
  if (
    stat &&
    (!stat.isFile() || stat.nlink !== 1 || (await fs.realpath(file)) !== file)
  ) {
    throw new Error(
      `Expected a regular project file without links: ${path.basename(file)}`
    );
  }
  return stat;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code !== 'ESRCH';
  }
}

/** Use per-checkout Git metadata so recovery copies cannot be staged by Git. */
export function keyProjectState(root: string): {
  directory: string;
  git: boolean;
} {
  const result = spawnSync('git', ['rev-parse', '--absolute-git-dir'], {
    cwd: root,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.status === 0) {
    const id = createHash('sha256').update(root).digest('hex').slice(0, 24);
    return {
      directory: path.join(result.stdout.trim(), `envx-keys-${id}`),
      git: true,
    };
  }
  for (let dir = root; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) {
      throw new Error(
        'Could not resolve Git metadata for private key recovery.'
      );
    }
    if (dir === path.dirname(dir)) {
      break;
    }
  }
  return { directory: path.join(root, '.envx-key-rotation'), git: false };
}

export class KeyTransaction {
  private readonly entries: Entry[] = [];

  constructor(
    readonly root: string,
    readonly directory: string
  ) {}

  private get journalPath() {
    return path.join(this.directory, 'journal.json');
  }

  private destination(relative: string): string {
    const absolute = path.resolve(this.root, relative);
    if (
      path.relative(this.root, absolute) !== relative ||
      relative === '' ||
      relative === '..' ||
      relative.startsWith(`..${path.sep}`)
    ) {
      throw new Error('Key transaction contains a path outside the project.');
    }
    return absolute;
  }

  private copyPath(index: number, kind: 'old' | 'new') {
    return path.join(this.directory, `${index}.${kind}`);
  }

  async begin(): Promise<void> {
    const setup = await fs.mkdtemp(`${this.directory}-prepare-`);
    try {
      await fs.writeFile(path.join(setup, 'owner'), String(process.pid), {
        mode: 0o600,
      });
      await fs.rename(setup, this.directory);
    } catch (error) {
      if (await fs.pathExists(this.directory)) {
        throw new Error(
          'Another key operation is active or needs recovery. Run envx key recover after it exits.'
        );
      }
      throw error;
    } finally {
      await fs.remove(setup);
    }
  }

  async stage(
    relative: string,
    prepare: (staged: string, original: string | null) => Promise<void>,
    privateFile = false
  ): Promise<void> {
    const file = this.destination(relative);
    const stat = await inspect(file);
    const parent = path.dirname(file);
    if (
      (await fs.realpath(parent)) !== parent ||
      (await fs.stat(parent)).dev !== (await fs.stat(this.directory)).dev
    ) {
      throw new Error(
        `Key rotation requires regular files on the project filesystem: ${relative}`
      );
    }
    const index = this.entries.length;
    const backup = this.copyPath(index, 'old');
    if (stat) {
      await fs.copyFile(file, backup, fs.constants.COPYFILE_EXCL);
      await fs.chmod(backup, privateFile ? 0o600 : stat.mode & 0o777);
    }
    const before = stat ? await fingerprint(backup) : null;
    const staged = this.copyPath(index, 'new');
    await prepare(staged, stat ? backup : null);
    await fs.chmod(
      staged,
      privateFile ? 0o600 : stat ? stat.mode & 0o777 : 0o644
    );
    this.entries.push({
      path: relative,
      before,
      after: await fingerprint(staged),
    });
  }

  private async check(entry: Entry): Promise<string | null> {
    const file = this.destination(entry.path);
    const parent = path.dirname(file);
    if ((await fs.realpath(parent)) !== parent) {
      throw new Error(
        `Project path changed during key operation: ${entry.path}`
      );
    }
    return (await inspect(file)) ? fingerprint(file) : null;
  }

  private async saveJournal(committed: boolean): Promise<void> {
    const next = `${this.journalPath}.next`;
    await fs.writeJson(
      next,
      { entries: this.entries, committed },
      { mode: 0o600 }
    );
    await fs.rename(next, this.journalPath);
  }

  async commit(
    validate: () => Promise<void>,
    verify?: () => Promise<void>
  ): Promise<void> {
    for (const entry of this.entries) {
      if ((await this.check(entry)) !== entry.before) {
        throw new Error(
          `Project file changed during key preparation: ${entry.path}`
        );
      }
    }
    await validate();
    await this.saveJournal(false);
    for (const [index, entry] of this.entries.entries()) {
      if ((await this.check(entry)) !== entry.before) {
        throw new Error(
          `Project file changed during key replacement: ${entry.path}`
        );
      }
      await fs.rename(
        this.copyPath(index, 'new'),
        this.destination(entry.path)
      );
    }
    await verify?.();
    await this.saveJournal(true);
  }

  async finish(): Promise<'rolled back' | 'cleaned up'> {
    const journal: Journal | null = await fs
      .readJson(this.journalPath)
      .catch((error: { code?: string }) => {
        if (error.code === 'ENOENT') {
          return null;
        }
        throw error;
      });
    if (journal && !journal.committed) {
      for (const entry of journal.entries) {
        const current = await this.check(entry);
        if (current !== entry.before && current !== entry.after) {
          throw new Error(
            `Recovery stopped because ${entry.path} was edited separately. Preserve that edit and restore the recorded version before retrying.`
          );
        }
      }
      for (const [index, entry] of Array.from(
        journal.entries.entries()
      ).reverse()) {
        const current = await this.check(entry);
        if (current === entry.before) {
          continue;
        }
        if (current !== entry.after) {
          throw new Error(
            `Recovery stopped because ${entry.path} changed during rollback.`
          );
        }
        const file = this.destination(entry.path);
        if (entry.before === null) {
          await fs.unlink(file);
        } else {
          const backup = this.copyPath(index, 'old');
          if ((await fingerprint(backup)) !== entry.before) {
            throw new Error(
              `Recovery backup did not verify for ${entry.path}.`
            );
          }
          await fs.rename(backup, file);
        }
      }
    }
    const cleanup = `${this.directory}-cleanup-${process.pid}`;
    await fs.rename(this.directory, cleanup);
    await fs.remove(cleanup);
    return journal && !journal.committed ? 'rolled back' : 'cleaned up';
  }

  async recover(
    options: { force?: boolean } = {}
  ): Promise<'rolled back' | 'cleaned up'> {
    const ownerFile = path.join(this.directory, 'owner');
    const rawOwner = await fs
      .readFile(ownerFile, 'utf-8')
      .catch((error: { code?: string }) => {
        if (options.force && error.code === 'ENOENT') {
          return null;
        }
        throw error;
      });
    const owner = rawOwner === null ? null : Number(rawOwner);
    if (
      !options.force &&
      (owner === null ||
        !Number.isSafeInteger(owner) ||
        owner <= 0 ||
        isRunning(owner))
    ) {
      throw new Error(
        'The key operation still has an active owner. Retry after it exits, or pass --force if that process is no longer running.'
      );
    }
    const claim = path.join(this.directory, `recover-${process.pid}`);
    await fs.writeFile(claim, '', { flag: 'wx', mode: 0o600 });
    try {
      const names = await fs.readdir(this.directory);
      if (
        names.some(name => {
          const match = /^recover-(\d+)$/.exec(name);
          return (
            match &&
            Number(match[1]) !== process.pid &&
            isRunning(Number(match[1]))
          );
        })
      ) {
        throw new Error('Another recovery is active. Retry after it exits.');
      }
      if (owner !== null) {
        const currentOwner = Number(await fs.readFile(ownerFile, 'utf-8'));
        if (currentOwner !== owner || !names.includes(path.basename(claim))) {
          throw new Error('The pending key operation changed. Retry recovery.');
        }
      }
      return await this.finish();
    } finally {
      await fs.remove(claim);
    }
  }
}
