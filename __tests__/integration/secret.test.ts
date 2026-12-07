import { execSync, spawnSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';

const CLI = path.join(__dirname, '../../dist/index.js');

const cli = (args: string[], cwd: string, input?: string) => {
  const result = spawnSync('node', [CLI, ...args], {
    cwd,
    input,
    encoding: 'utf-8',
    env: { ...process.env, ENVX_NO_HINTS: '1' },
  });
  return {
    code: result.status,
    output: `${result.stdout}${result.stderr}`,
  };
};

let hasGpg = true;
try {
  execSync('gpg --version', { stdio: 'pipe' });
} catch {
  hasGpg = false;
}
const gpgDescribe = hasGpg ? describe : describe.skip;

gpgDescribe('envx secret (integration)', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'envx-int-secret-'))
    );
    execSync('git init -q', { cwd: root });
    await fs.writeFile(
      path.join(root, '.envrc'),
      'export PRODUCTION_SECRET="prod-pass"\nexport STAGING_SECRET="stage-pass"\n'
    );
    await fs.ensureDir(path.join(root, 'src/deep'));
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  const set = (name: string, value: string, extra: string[] = [], cwd = root) =>
    cli(['secret', 'set', name, '--stdin', ...extra], cwd, value);

  it('sets a value without writing plaintext, and run injects it from a subdirectory', async () => {
    const value = 'p@ss$word "q" \'x\'';
    expect(set('DB_PASSWORD', value, ['-e', 'production']).code).toBe(0);

    const files = await fs.readdir(root);
    expect(files).toContain('.env.production.gpg');
    expect(files).not.toContain('.env.production');
    expect(files.some(f => f.includes('.tmp-'))).toBe(false);

    const result = cli(
      [
        'run',
        '-e',
        'production',
        '--',
        'node',
        '-e',
        'process.stdout.write(process.env.DB_PASSWORD)',
      ],
      path.join(root, 'src/deep')
    );
    expect(result.code).toBe(0);
    expect(result.output).toBe(value);
  });

  it('edits from a subdirectory target the root file', async () => {
    set('A', '1', ['-e', 'production'], path.join(root, 'src/deep'));
    expect(await fs.pathExists(path.join(root, '.env.production.gpg'))).toBe(
      true
    );
    expect(
      await fs.pathExists(path.join(root, 'src/deep/.env.production.gpg'))
    ).toBe(false);
  });

  it('prefers a package-local stage file in a monorepo', async () => {
    const pkg = path.join(root, 'src');
    set('ROOT_ONLY', '1', ['-e', 'production']);
    await fs.writeFile(path.join(pkg, '.env.production'), 'LOCAL=1\n');

    const result = set(
      'NEW',
      '2',
      ['-e', 'production', '--sync-from', 'plain'],
      pkg
    );
    expect(result.code).toBe(0);

    const list = cli(['secret', 'list', '-e', 'production'], pkg);
    expect(list.output).toContain('LOCAL');
    expect(list.output).toContain('NEW');
    expect(list.output).not.toContain('ROOT_ONLY');
  });

  it('requires --force to overwrite in non-interactive shells', () => {
    set('A', '1', ['-e', 'production']);
    const blocked = set('A', '2', ['-e', 'production']);
    expect(blocked.code).toBe(2);
    expect(blocked.output).toMatch(/--force/);

    expect(set('A', '2', ['-e', 'production', '--force']).code).toBe(0);
  });

  it('lists names per stage in a table, never values', () => {
    set('SHARED', 'shared-value', ['-e', 'production']);
    set('PROD_ONLY', 'prod-value', ['-e', 'production']);
    set('SHARED', 'shared-value', ['-e', 'staging']);

    const result = cli(['secret', 'list'], root);
    expect(result.code).toBe(0);
    expect(result.output).toContain('PROD_ONLY');
    expect(result.output).toContain('SHARED');
    expect(result.output).toContain('production');
    expect(result.output).toContain('staging');
    expect(result.output).not.toContain('shared-value');
    expect(result.output).not.toContain('prod-value');
  });

  it('refuses to edit diverged copies, shows the diff, and syncs on request', async () => {
    set('A', '1', ['-e', 'production']);
    await fs.writeFile(path.join(root, '.env.production'), 'A="1"\nEXTRA=2\n');

    const refused = set('B', '3', ['-e', 'production']);
    expect(refused.code).toBe(2);
    expect(refused.output).toMatch(/\+ EXTRA/);
    expect(refused.output).toMatch(/--sync-from/);

    const listed = cli(['secret', 'list', '-e', 'production'], root);
    expect(listed.output).toMatch(/differs/);

    const synced = cli(
      ['secret', 'sync', '-e', 'production', '--from', 'plain'],
      root
    );
    expect(synced.code).toBe(0);

    const after = cli(['secret', 'list', '-e', 'production'], root);
    expect(after.output).toContain('EXTRA');
    expect(after.output).not.toMatch(/differs/);
  });

  it('remove requires --yes when not interactive', () => {
    set('A', '1', ['-e', 'production']);
    set('B', '2', ['-e', 'production']);

    expect(cli(['secret', 'remove', 'A', '-e', 'production'], root).code).toBe(
      2
    );
    expect(
      cli(['secret', 'rm', 'A', '-e', 'production', '--yes'], root).code
    ).toBe(0);

    const list = cli(['secret', 'ls', '-e', 'production'], root);
    expect(list.output).not.toMatch(/^\s+A$/m);
    expect(list.output).toMatch(/^\s+B$/m);
  });

  it('without --stdin in a non-interactive shell, hands the command back to the user', () => {
    const result = cli(['secret', 'set', 'API_KEY', '-e', 'production'], root);
    expect(result.code).toBe(2);
    expect(result.output).toContain(
      'Run "envx secret set API_KEY -e production" in your own terminal'
    );
    expect(result.output).toMatch(/Never paste a real secret/);
  });

  it('rejects invalid names and a missing stage with exit code 2', () => {
    expect(set('1BAD', 'v', ['-e', 'production']).code).toBe(2);
    expect(set('GOOD', 'v').code).toBe(2);
  });

  it('does not mutate diverged files when set or remove fails validation in non-interactive shells', async () => {
    set('A', '1', ['-e', 'production']);
    const plainFile = path.join(root, '.env.production');
    await fs.writeFile(plainFile, 'A="1"\nEXTRA=2\n');

    // Missing --stdin
    const noStdin = cli(
      ['secret', 'set', 'B', '-e', 'production', '--sync-from', 'encrypted'],
      root
    );
    expect(noStdin.code).toBe(2);
    expect(await fs.readFile(plainFile, 'utf-8')).toBe('A="1"\nEXTRA=2\n');

    // Missing --force on existing key
    const noForce = set('A', '9', [
      '-e',
      'production',
      '--sync-from',
      'encrypted',
    ]);
    expect(noForce.code).toBe(2);
    expect(await fs.readFile(plainFile, 'utf-8')).toBe('A="1"\nEXTRA=2\n');

    // Missing --yes on remove
    const noYes = cli(
      ['secret', 'remove', 'A', '-e', 'production', '--sync-from', 'encrypted'],
      root
    );
    expect(noYes.code).toBe(2);
    expect(await fs.readFile(plainFile, 'utf-8')).toBe('A="1"\nEXTRA=2\n');
  });

  it('secret sync suggests --from (not --sync-from) in non-interactive shells', async () => {
    set('A', '1', ['-e', 'production']);
    await fs.writeFile(path.join(root, '.env.production'), 'A="1"\nEXTRA=2\n');

    const refused = cli(['secret', 'sync', '-e', 'production'], root);
    expect(refused.code).toBe(2);
    expect(refused.output).toMatch(/--from plain\|encrypted/);
    expect(refused.output).not.toMatch(/--sync-from/);
  });

  it('secret list -e exits 4 on a wrong passphrase', () => {
    set('A', '1', ['-e', 'production']);
    const failed = cli(
      ['secret', 'list', '-e', 'production', '-p', 'wrong-pass'],
      root
    );
    expect(failed.code).toBe(4);
  });

  it('round-trips a trailing-backslash value without corrupting neighboring keys', () => {
    expect(set('PATH_VAL', 'trailing\\', ['-e', 'production']).code).toBe(0);
    expect(set('OTHER', 'keep-me', ['-e', 'production']).code).toBe(0);

    const ran = cli(
      [
        'run',
        '-e',
        'production',
        '--',
        'node',
        '-e',
        'process.stdout.write(JSON.stringify([process.env.PATH_VAL, process.env.OTHER]))',
      ],
      root
    );
    expect(ran.code).toBe(0);
    expect(ran.output).toBe(JSON.stringify(['trailing\\', 'keep-me']));

    expect(
      cli(['secret', 'rm', 'PATH_VAL', '-e', 'production', '--yes'], root).code
    ).toBe(0);
    const list = cli(['secret', 'ls', '-e', 'production'], root);
    expect(list.output).toMatch(/^\s+OTHER$/m);
    expect(list.output).not.toMatch(/^\s+PATH_VAL$/m);
  });
});
