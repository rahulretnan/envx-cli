import { spawnSync } from 'child_process';
import { Command } from 'commander';
import fastGlob from 'fast-glob';
import fs from 'fs-extra';
import path from 'path';
import { envxrcFileConfigSchema } from '../schemas';
import { ExitCode } from '../types';
import { CliUtils, ExecUtils } from '../utils/exec';
import { FileUtils } from '../utils/file';
import { InteractiveUtils } from '../utils/interactive';
import { KeyTransaction, keyProjectState } from '../utils/key-transaction';
import { reencrypt } from '../utils/rotate-gpg';

interface Options {
  cwd?: string;
  environment?: string;
  files?: boolean;
  all?: boolean;
  dryRun?: boolean;
  yes?: boolean;
  force?: boolean;
}

class KeyError extends Error {
  constructor(
    message: string,
    readonly exitCode = ExitCode.INVALID_ARGS
  ) {
    super(message);
  }
}

const envrcName = '.envrc';
const filesKey = FileUtils.FILES_SECRET_NAME;
const keyName = /^[A-Z0-9_-]+_SECRET$/;

function gitStatus(root: string, args: string[]): number {
  const result = spawnSync('git', args, { cwd: root, stdio: 'ignore' });
  if (result.status !== 0 && result.status !== 1) {
    throw new KeyError(
      'Could not verify Git protection for .envrc.',
      ExitCode.FILE_ERROR
    );
  }
  return result.status;
}

async function readOptional(file: string): Promise<string | null> {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || (await fs.realpath(file)) !== file) {
      throw new KeyError(
        `Expected a regular file: ${path.basename(file)}`,
        ExitCode.FILE_ERROR
      );
    }
    return await fs.readFile(file, 'utf-8');
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function project(options: Options) {
  const cwd = await fs.realpath(options.cwd ?? process.cwd());
  const root = (await FileUtils.findProjectRoot(cwd)) ?? cwd;
  const state = keyProjectState(root);
  const envrc = path.join(root, envrcName);
  const config = path.join(root, '.envxrc');
  return {
    root,
    state,
    envrc,
    config,
    transaction: new KeyTransaction(root, state.directory),
  };
}

type Project = Awaited<ReturnType<typeof project>>;

async function readRegistry(ctx: Project) {
  const source = await readOptional(ctx.config);
  try {
    return {
      source,
      config:
        source === null ? {} : envxrcFileConfigSchema.parse(JSON.parse(source)),
    };
  } catch {
    throw new KeyError(
      'Fix the project .envxrc before changing keys.',
      ExitCode.FILE_ERROR
    );
  }
}

type Registry = Awaited<ReturnType<typeof readRegistry>>['config'];

function definitions(lines: string[], key: string): number[] {
  if (!keyName.test(key)) {
    return [];
  }
  const assignment = new RegExp(`(?:^|[;\\s])${key}\\s*=`);
  return lines.flatMap((line, index) =>
    !line.trimStart().startsWith('#') && assignment.test(line) ? [index] : []
  );
}

function passphraseLine(
  lines: string[],
  key: string
): { index: number; value: string; prefix: string } {
  const matches = definitions(lines, key);
  const index = matches[0];
  const match =
    matches.length === 1
      ? lines[index].match(
          new RegExp(`^([ \\t]*export +${key}[ \\t]*=)(.*?)[ \\t]*(\\r?)$`)
        )
      : null;
  const literal = match?.[2];
  let value: string | undefined;
  if (literal && /^'[^']*'(?:\\''[^']*')*$/.test(literal)) {
    value = literal.slice(1, -1).replace(/'\\''/g, "'");
  } else if (literal && /^"[^"]*"$/.test(literal)) {
    value = literal.slice(1, -1);
  } else if (literal && /^[^\s"'#;`$]+$/.test(literal)) {
    value = literal;
  }
  if (!match || !value || /[\r\n\0]/.test(value)) {
    throw new KeyError(
      `Expected one simple export for ${key} in .envrc. Check its definition before rotating.`
    );
  }
  return { index, value, prefix: match[1] };
}

async function ciphertextExists(file: string): Promise<boolean> {
  try {
    await fs.lstat(file);
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

async function initFiles(options: Options): Promise<void> {
  if (!options.files) {
    throw new KeyError('Select the file passphrase with --files.');
  }
  const ctx = await project(options);
  const { source, config } = await readRegistry(ctx);
  const current = await readOptional(ctx.envrc);
  if (definitions((current ?? '').split('\n'), filesKey).length) {
    throw new KeyError(
      'FILES_SECRET is already defined. Use envx key rotate --files.'
    );
  }
  const globals = config.files?.filter(entry => !entry.stage) ?? [];
  for (const entry of globals) {
    if (await ciphertextExists(path.join(ctx.root, `${entry.path}.gpg`))) {
      throw new KeyError(
        'Global ciphertext already exists. Restore its original FILES_SECRET first.'
      );
    }
  }
  const scopes = await collectTargets(ctx, config, {});
  if (scopes.get(filesKey)?.length) {
    throw new KeyError(
      'Existing ciphertext may use FILES_SECRET. Restore its original passphrase first.'
    );
  }

  await withTransaction(ctx, async transaction => {
    const eol = current?.includes('\r\n') ? '\r\n' : '\n';
    const prefix =
      current && !current.endsWith('\n') ? current + eol : (current ?? '');
    if (
      ctx.state.git &&
      gitStatus(ctx.root, ['check-ignore', '-q', '--', envrcName]) !== 0
    ) {
      await transaction.stage('.gitignore', async (staged, original) => {
        const contents = original ? await fs.readFile(original, 'utf-8') : '';
        const separator = contents && !contents.endsWith('\n') ? '\n' : '';
        await fs.writeFile(staged, `${contents + separator}/.envrc\n`);
      });
    }
    await transaction.stage(
      envrcName,
      async staged => {
        await fs.writeFile(
          staged,
          `${prefix}export ${filesKey}="${FileUtils.generateRandomSecret()}"${eol}`,
          { mode: 0o600 }
        );
      },
      true
    );
    await transaction.commit(
      async () => {
        if (
          (await readOptional(ctx.envrc)) !== current ||
          (await readOptional(ctx.config)) !== source ||
          (await collectTargets(ctx, config, {})).get(filesKey)?.length
        ) {
          throw new KeyError(
            'Project inputs changed. Retry key initialization.'
          );
        }
      },
      async () => {
        if (
          ctx.state.git &&
          gitStatus(ctx.root, ['check-ignore', '-q', '--', envrcName]) !== 0
        ) {
          throw new KeyError(
            'Could not ignore .envrc in Git. Verify your ignore rules.'
          );
        }
      }
    );
  });
  CliUtils.success('Generated FILES_SECRET in .envrc.');
}

async function collectTargets(
  ctx: Project,
  config: Registry,
  options: Options
): Promise<Map<string, string[]>> {
  const { root } = ctx;
  const groups = new Map<string, string[]>();
  const requested = options.files
    ? filesKey
    : options.environment
      ? FileUtils.generateSecretVariableName(options.environment)
      : undefined;
  const stages = new Set<string>(config.environments ?? []);
  const paths = new Map<string, string>();
  const add = (key: string, file: string) => {
    const previous = paths.get(file);
    if (previous && previous !== key) {
      throw new KeyError(`Conflicting passphrase groups for ${file}.`);
    }
    if (previous) {
      return;
    }
    paths.set(file, key);
    const group = groups.get(key) ?? [];
    group.push(file);
    groups.set(key, group);
  };

  const excludes = config.excludeDirs ?? FileUtils.DEFAULT_EXCLUDE_DIRS;
  const ignored = config.ignore ?? FileUtils.DEFAULT_IGNORE_PATTERNS;
  const envFiles = await fastGlob('**/.env.*', {
    cwd: root,
    dot: true,
    onlyFiles: false,
    followSymbolicLinks: false,
    ignore: ['**/.git/**', ...excludes.map(dir => `**/${dir}/**`)],
  });
  for (const file of envFiles) {
    const match = /^\.env\.([^.]+)(\.gpg)?$/.exec(path.basename(file));
    if (
      !match ||
      (!match[2] &&
        ignored.some(name => name.toLowerCase() === match[1].toLowerCase()))
    ) {
      continue;
    }
    const directory = path.join(root, path.dirname(file));
    if (
      (await FileUtils.findProjectRoot(directory)) !== root &&
      directory !== root
    ) {
      continue;
    }
    const stage = match[1];
    stages.add(stage);
    if (match[2]) {
      add(FileUtils.generateSecretVariableName(stage), path.normalize(file));
    }
  }

  for (const entry of config.files ?? []) {
    const file = path.normalize(`${entry.path}.gpg`);
    const key = entry.stage
      ? FileUtils.generateSecretVariableName(entry.stage)
      : filesKey;
    if (entry.stage) {
      stages.add(entry.stage);
    }
    if (await ciphertextExists(path.join(root, file))) {
      add(key, file);
    }
  }

  if (
    requested === filesKey &&
    Array.from(stages).some(stage => stage.toUpperCase() === 'FILES') &&
    (options.files || config.files?.some(entry => !entry.stage))
  ) {
    throw new KeyError(
      'A stage named files shares FILES_SECRET. Use --all to review and rotate the shared group.'
    );
  }

  if (options.all) {
    for (const stage of stages) {
      const key = FileUtils.generateSecretVariableName(stage);
      if (!groups.has(key)) {
        groups.set(key, []);
      }
    }
    if (!groups.has(filesKey)) {
      groups.set(filesKey, []);
    }
  }

  return requested
    ? new Map([[requested, groups.get(requested) ?? []]])
    : groups;
}

async function withTransaction(
  ctx: Project,
  operation: (transaction: KeyTransaction) => Promise<void>
) {
  if (ctx.state.git) {
    const tracked = spawnSync('git', ['ls-files', '-z', '--', envrcName], {
      cwd: ctx.root,
    });
    if (tracked.status !== 0 || tracked.stdout.length > 0) {
      throw new KeyError(
        'Remove .envrc from the Git index and ignore it before changing keys.'
      );
    }
  }
  await ctx.transaction.begin();
  await operation(ctx.transaction).finally(async () => {
    try {
      await ctx.transaction.finish();
    } catch {
      throw new KeyError(
        'Key operation needs recovery. Run envx key recover before using the affected files.',
        ExitCode.FILE_ERROR
      );
    }
  });
}

async function rotate(options: Options): Promise<void> {
  if (
    [options.environment, options.files, options.all].filter(Boolean).length !==
    1
  ) {
    throw new KeyError(
      'Select exactly one scope: -e <stage>, --files, or --all.'
    );
  }
  if (
    options.environment &&
    !FileUtils.isValidEnvironmentName(options.environment)
  ) {
    throw new KeyError(
      `Invalid environment name: ${options.environment}. Use only letters, numbers, hyphens, and underscores.`
    );
  }
  const ctx = await project(options);
  const current = await readOptional(ctx.envrc);
  if (current === null) {
    throw new KeyError('No .envrc found for this project.');
  }
  const { source, config } = await readRegistry(ctx);
  const lines = current.split('\n');
  const targets = await collectTargets(ctx, config, options);
  const plan = Array.from(targets.entries())
    .filter(
      ([key, files]) => files.length > 0 || definitions(lines, key).length > 0
    )
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, files]) => {
      if (!keyName.test(key)) {
        throw new KeyError(
          `Unsupported .envrc variable name for key rotation: ${key}.`
        );
      }
      return { key, files: files.sort(), ...passphraseLine(lines, key) };
    });
  if (!plan.length) {
    throw new KeyError(
      'No initialized passphrases or ciphertext found for this scope.'
    );
  }

  CliUtils.info(`Key rotation in ${ctx.envrc}`);
  for (const { key, files } of plan) {
    console.log(`  ${key} (${files.length} encrypted files)`);
    for (const file of files) {
      console.log(`    ${file}`);
    }
  }
  if (options.dryRun) {
    return;
  }

  if (process.platform === 'win32') {
    throw new KeyError(
      'Key rotation requires POSIX GPG pipes. Use macOS, Linux, or WSL.'
    );
  }
  if (!options.yes) {
    if (!InteractiveUtils.isInteractive()) {
      throw new KeyError(
        'Use --yes to confirm this scope in a non-interactive shell.'
      );
    }
    if (
      !(await InteractiveUtils.confirmOperation(
        'Rotate these passphrases and re-encrypt these files?',
        false
      ))
    ) {
      throw new KeyError('Rotation cancelled.', ExitCode.USER_CANCELLED);
    }
  }
  if (
    plan.some(group => group.files.length > 0) &&
    !ExecUtils.isGpgAvailable()
  ) {
    throw new KeyError('GPG is required for key rotation.', ExitCode.GPG_ERROR);
  }

  await withTransaction(ctx, async transaction => {
    const next = [...lines];
    for (const { key, files, index, prefix, value } of plan) {
      const replacement = FileUtils.generateRandomSecret();
      for (const file of files) {
        await transaction.stage(file, async (staged, original) => {
          if (original === null) {
            throw new KeyError(
              `Ciphertext disappeared: ${file}.`,
              ExitCode.FILE_ERROR
            );
          }
          try {
            await reencrypt(original, staged, value, replacement);
          } catch (error) {
            throw new KeyError(
              `${key} / ${file}: ${(error as Error).message}`,
              ExitCode.GPG_ERROR
            );
          }
        });
      }
      next[index] =
        `${prefix}"${replacement}"${lines[index].endsWith('\r') ? '\r' : ''}`;
    }
    await transaction.stage(
      envrcName,
      async staged => {
        await fs.writeFile(staged, next.join('\n'), { mode: 0o600 });
      },
      true
    );
    await transaction.commit(async () => {
      const discovered = await collectTargets(ctx, config, options);
      if (
        (await readOptional(ctx.envrc)) !== current ||
        (await readOptional(ctx.config)) !== source ||
        JSON.stringify(
          [...discovered].sort().map(([key, files]) => [key, files.sort()])
        ) !==
          JSON.stringify(
            [...targets].sort().map(([key, files]) => [key, files.sort()])
          )
      ) {
        throw new KeyError('Project inputs changed. Retry rotation.');
      }
    });
  });
  CliUtils.success(
    'Rotation verified. Share the updated passphrases through your usual secure channel and update any CI copies.'
  );
}

export function createKeyCommand(): Command {
  const command = new Command('key').description(
    'Initialize or rotate GPG passphrases'
  );
  const action =
    (operation: (options: Options) => Promise<void>) =>
    async (options: Options) => {
      try {
        await operation(options);
      } catch (error) {
        CliUtils.error((error as Error).message);
        process.exit(
          error instanceof KeyError ? error.exitCode : ExitCode.FILE_ERROR
        );
      }
    };

  command
    .command('init')
    .description(
      'Generate a missing passphrase without replacing existing keys'
    )
    .option('--files', 'Initialize FILES_SECRET')
    .option('-c, --cwd <path>', 'Working directory path')
    .action(action(initFiles));

  command
    .command('rotate')
    .description('Replace passphrases and re-encrypt existing ciphertext')
    .option(
      '-e, --environment <stage>',
      'Rotate a stage and its registered files'
    )
    .option('--files', 'Rotate FILES_SECRET and global registered files')
    .option('--all', 'Rotate all managed passphrase groups in this project')
    .option('--dry-run', 'Preview names and paths without modifying files')
    .option('--yes', 'Confirm the selected scope')
    .option('-c, --cwd <path>', 'Working directory path')
    .action(action(rotate));

  command
    .command('recover')
    .description(
      'Roll back an interrupted key operation or finish committed cleanup'
    )
    .option(
      '-f, --force',
      'Recover even if the recorded owner PID appears active (e.g. after PID reuse)'
    )
    .option('-c, --cwd <path>', 'Working directory path')
    .action(
      action(async options => {
        const ctx = await project(options);
        if (!(await fs.pathExists(ctx.state.directory))) {
          CliUtils.info('No interrupted key operation found.');
          return;
        }
        const result = await ctx.transaction.recover({
          force: Boolean(options.force),
        });
        CliUtils.success(`Key operation ${result}.`);
      })
    );
  return command;
}
