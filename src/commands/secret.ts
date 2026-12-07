import chalk from 'chalk';
import { Command } from 'commander';
import fs from 'fs-extra';
import path from 'path';
import { validateSecretOptions } from '../schemas';
import { ExitCode } from '../types';
import { CliUtils, ExecUtils } from '../utils/exec';
import { FileUtils } from '../utils/file';
import { InteractiveUtils } from '../utils/interactive';
import { SecretUtils } from '../utils/secret';

/**
 * Error carrying a specific exit code, mirroring RunError in run.ts.
 */
class SecretError extends Error {
  constructor(
    message: string,
    public exitCode: ExitCode
  ) {
    super(message);
  }
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
type RawSecretOptions = any;

type SyncSide = 'plain' | 'encrypted';
type PendingSync = 'encrypt-plain' | SyncSide;
type SyncFlag = '--from' | '--sync-from';

export interface StageContext {
  stage: string;
  cwd: string;
  root: string;
  dir: string;
  encryptedPath: string;
  plainPath: string;
  encryptedExists: boolean;
  plainExists: boolean;
}

interface PendingEnvrc {
  varName: string;
  value: string;
}

interface Vault {
  ctx: StageContext;
  passphrase: string;
  content: string;
  /** The plaintext sibling exists and must be kept identical. */
  mirrorPlain: boolean;
  /** No file existed yet; the first save creates it. */
  created: boolean;
  /** Pending sync chosen while opening the vault (committed on save/sync). */
  pendingSync?: PendingSync;
  /** Newly generated passphrase to save to `.envrc` when the write commits. */
  pendingEnvrc?: PendingEnvrc;
}

const actionWrapper =
  (fn: (...args: string[]) => Promise<void>, label: string) =>
  async (...args: unknown[]) => {
    try {
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      await (fn as any)(...args);
    } catch (error) {
      CliUtils.error(
        `${label} failed: ${error instanceof Error ? error.message : String(error)}`
      );
      const exit =
        (error as { exitCode?: number }).exitCode ?? ExitCode.GENERAL_ERROR;
      process.exit(exit);
    }
  };

const SYNC_HELP = 'If the plaintext copy differs, let this side win';

export const createSecretCommand = (): Command => {
  const secret = new Command('secret');

  secret.description(
    'Set, remove, and list variables inside encrypted env files without writing plaintext'
  );

  secret
    .command('set <name>')
    .description('Set a variable in .env.<stage>.gpg (prompts for the value)')
    .option('-e, --environment <env>', 'Stage to edit')
    .option('--stdin', 'Read the value from stdin instead of prompting')
    .option('-f, --force', 'Overwrite an existing variable without asking')
    .option('--sync-from <side>', `${SYNC_HELP}: plain | encrypted`)
    .option('-p, --passphrase <passphrase>', 'Passphrase for the stage')
    .option('-c, --cwd <path>', 'Working directory path')
    .action(actionWrapper(executeSecretSet, 'Secret set'));

  secret
    .command('remove <name>')
    .alias('rm')
    .description('Remove a variable from .env.<stage>.gpg')
    .option('-e, --environment <env>', 'Stage to edit')
    .option('-y, --yes', 'Skip the typed confirmation')
    .option('--sync-from <side>', `${SYNC_HELP}: plain | encrypted`)
    .option('-p, --passphrase <passphrase>', 'Passphrase for the stage')
    .option('-c, --cwd <path>', 'Working directory path')
    .action(actionWrapper(executeSecretRemove, 'Secret remove'));

  secret
    .command('list')
    .alias('ls')
    .description('List variable names (never values) per stage')
    .option('-e, --environment <env>', 'Only list this stage')
    .option('-p, --passphrase <passphrase>', 'Passphrase for the stage(s)')
    .option('-c, --cwd <path>', 'Working directory path')
    .action(actionWrapper(executeSecretList, 'Secret list'));

  secret
    .command('sync')
    .description(
      'Reconcile .env.<stage> and .env.<stage>.gpg when they have diverged'
    )
    .option('-e, --environment <env>', 'Stage to sync')
    .option('--from <side>', 'Side that wins: plain | encrypted')
    .option('-p, --passphrase <passphrase>', 'Passphrase for the stage')
    .option('-c, --cwd <path>', 'Working directory path')
    .action(actionWrapper(executeSecretSync, 'Secret sync'));

  return secret;
};

// ---------------------------------------------------------------------------
// Shared plumbing
// ---------------------------------------------------------------------------

function label(ctx: StageContext, filePath: string): string {
  return path.relative(ctx.cwd, filePath) || path.basename(filePath);
}

function requireGpg(): void {
  if (!ExecUtils.isGpgAvailable()) {
    InteractiveUtils.displayPrerequisites();
    throw new SecretError(
      'GPG is not available. Please install GPG.',
      ExitCode.GPG_ERROR
    );
  }
}

/**
 * Stages known in the project. When `onlyVisible` is true, filters to stages
 * whose env file actually resolves from `cwd` upward so pickers for
 * `remove`/`sync` don't offer dead-end stages.
 */
async function collectStages(
  cwd: string,
  root: string,
  onlyVisible: boolean = false
): Promise<string[]> {
  const names = new Set(await FileUtils.findAllEnvironments(root));
  const config = await FileUtils.readEnvxrc(root);
  for (const env of config.environments ?? []) {
    names.add(env);
  }
  const sorted = [...names].sort();
  if (!onlyVisible) {
    return sorted;
  }

  const visible: string[] = [];
  for (const stage of sorted) {
    const location = await FileUtils.resolveStageDirUpward(stage, cwd);
    if (location.encryptedExists || location.plainExists) {
      visible.push(stage);
    }
  }
  return visible;
}

export async function resolveStageContext(
  rawOptions: RawSecretOptions,
  opts: { allowNew: boolean; message: string }
): Promise<StageContext> {
  const cwd = path.resolve(rawOptions.cwd || ExecUtils.getCurrentDir());
  const root = (await FileUtils.findProjectRoot(cwd)) ?? cwd;

  let stage = rawOptions.environment ? String(rawOptions.environment) : '';
  if (!stage) {
    if (!InteractiveUtils.isInteractive()) {
      throw new SecretError(
        '-e/--environment is required in non-interactive shells',
        ExitCode.INVALID_ARGS
      );
    }
    const candidates = await collectStages(cwd, root, !opts.allowNew);
    if (!opts.allowNew && candidates.length === 0) {
      throw new SecretError(
        `No environment files found from ${cwd} up to the project root.`,
        ExitCode.FILE_ERROR
      );
    }
    stage = await InteractiveUtils.selectOrCreateEnvironment(
      candidates,
      opts.message,
      opts.allowNew
    );
  }

  const location = await FileUtils.resolveStageDirUpward(stage, cwd);
  return { stage, cwd, root, ...location };
}

async function ensureGitignore(ctx: StageContext): Promise<void> {
  if (!(await fs.pathExists(path.join(ctx.root, '.git')))) {
    return;
  }
  const result = await FileUtils.updateGitignore(ctx.root);
  if (!result.success) {
    CliUtils.warning(`Could not update .gitignore: ${result.message}`);
  }
}

async function appendEnvrcSecret(
  ctx: StageContext,
  varName: string,
  value: string
): Promise<void> {
  const dir = (await FileUtils.findEnvrcUpward(ctx.cwd)) ?? ctx.root;
  const envrcPath = path.join(dir, '.envrc');
  const existing = (await FileUtils.fileExists(envrcPath))
    ? await fs.readFile(envrcPath, 'utf-8')
    : '';
  const separator = existing && !existing.endsWith('\n') ? '\n' : '';
  // Close the quoted literal only to insert an escaped apostrophe.
  const literal = `'${value.replace(/'/g, "'\\''")}'`;
  await fs.writeFile(
    envrcPath,
    `${existing}${separator}export ${varName}=${literal}\n`,
    { encoding: 'utf-8', mode: 0o600 }
  );
  CliUtils.success(`Saved ${chalk.cyan(varName)} to ${label(ctx, envrcPath)}`);
  await ensureGitignore(ctx);
}

/**
 * Passphrase: -p > <STAGE>_SECRET in the nearest .envrc > prompt. When
 * `creating`, there is no ciphertext to check against, so offer to
 * generate one and persist it to .envrc (deferred until the vault saves).
 */
async function resolvePassphrase(
  ctx: StageContext,
  rawOptions: RawSecretOptions,
  creating: boolean
): Promise<{ passphrase: string; pendingEnvrc?: PendingEnvrc }> {
  if (rawOptions.passphrase) {
    return { passphrase: String(rawOptions.passphrase) };
  }

  const varName = FileUtils.generateSecretVariableName(ctx.stage);
  const envrc = await FileUtils.readEnvrcNearest(ctx.cwd);
  if (envrc[varName]) {
    return { passphrase: envrc[varName] };
  }

  if (!InteractiveUtils.isInteractive()) {
    throw new SecretError(
      `No passphrase for '${ctx.stage}'. Pass -p/--passphrase or set ${varName} in .envrc.`,
      ExitCode.INVALID_ARGS
    );
  }

  if (!creating) {
    return {
      passphrase: await InteractiveUtils.promptPassphrase(
        `Enter passphrase for ${ctx.stage} (${varName}):`
      ),
    };
  }

  CliUtils.info(
    `No ${chalk.cyan(varName)} in .envrc — ${ctx.stage} needs a passphrase.`
  );
  const generated = await InteractiveUtils.promptSecret(ctx.stage);
  if (
    await InteractiveUtils.confirmOperation(
      `Save it to .envrc as ${varName}?`,
      true
    )
  ) {
    return {
      passphrase: generated,
      pendingEnvrc: { varName, value: generated },
    };
  }

  CliUtils.warning(
    'Passphrase not saved — keep it somewhere safe, it is required to decrypt.'
  );
  return { passphrase: generated };
}

function decryptOrThrow(ctx: StageContext, passphrase: string): string {
  const result = ExecUtils.decryptFileToString(ctx.encryptedPath, passphrase);
  if (!result.success) {
    throw new SecretError(
      `Could not decrypt ${label(ctx, ctx.encryptedPath)} (wrong passphrase?): ${result.error ?? 'unknown error'}`,
      ExitCode.GPG_ERROR
    );
  }
  return result.content ?? '';
}

async function encryptOrThrow(
  ctx: StageContext,
  content: string,
  passphrase: string
): Promise<void> {
  const result = await ExecUtils.encryptStringToFile(
    content,
    ctx.encryptedPath,
    passphrase
  );
  if (!result.success) {
    throw new SecretError(
      `Failed to write ${label(ctx, ctx.encryptedPath)}: ${result.message}`,
      ExitCode.GPG_ERROR
    );
  }
}

export function printDiff(
  ctx: StageContext,
  plain: string,
  encrypted: string
): void {
  const plainLabel = label(ctx, ctx.plainPath);
  const encLabel = label(ctx, ctx.encryptedPath);
  const diff = SecretUtils.diffEnv(plain, encrypted);

  CliUtils.warning(`${plainLabel} and ${encLabel} have diverged:`);
  for (const key of diff.onlyInPlain) {
    console.log(
      `  ${chalk.green('+')} ${key}  ${chalk.gray(`only in ${plainLabel}`)}`
    );
  }
  for (const key of diff.onlyInEncrypted) {
    console.log(
      `  ${chalk.red('-')} ${key}  ${chalk.gray(`only in ${encLabel}`)}`
    );
  }
  for (const key of diff.changed) {
    console.log(
      `  ${chalk.yellow('~')} ${key}  ${chalk.gray('value differs')}`
    );
  }
  if (diff.formattingOnly) {
    console.log(
      chalk.gray('  comments or formatting differ (same keys and values)')
    );
  }
}

/**
 * Both copies exist and differ: show the key-level diff and decide which side
 * wins (flag or prompt). Does not write to disk yet — callers commit via
 * `saveVault` or `commitSync` once all validations and prompts succeed.
 */
async function chooseSyncDirection(
  ctx: StageContext,
  plain: string,
  encrypted: string,
  side: SyncSide | undefined,
  syncFlag: SyncFlag
): Promise<{ direction: SyncSide; content: string }> {
  const plainLabel = label(ctx, ctx.plainPath);
  const encLabel = label(ctx, ctx.encryptedPath);
  printDiff(ctx, plain, encrypted);

  let direction: SyncSide | 'cancel' | undefined = side;
  if (!direction) {
    if (!InteractiveUtils.isInteractive()) {
      const message =
        syncFlag === '--from'
          ? `Refusing to sync while ${plainLabel} and ${encLabel} differ. Re-run with --from plain|encrypted.`
          : `Refusing to edit while ${plainLabel} and ${encLabel} differ. ` +
            `Re-run with --sync-from plain|encrypted, or run "envx secret sync -e ${ctx.stage}".`;
      throw new SecretError(message, ExitCode.INVALID_ARGS);
    }
    direction = await InteractiveUtils.selectSyncDirection(
      plainLabel,
      encLabel
    );
  }

  if (direction === 'cancel') {
    throw new SecretError(
      'Cancelled — nothing was changed.',
      ExitCode.USER_CANCELLED
    );
  }

  return {
    direction,
    content: direction === 'plain' ? plain : encrypted,
  };
}

async function openVault(
  ctx: StageContext,
  rawOptions: RawSecretOptions,
  opts: { allowCreate: boolean; side?: SyncSide; syncFlag?: SyncFlag }
): Promise<Vault> {
  const plainLabel = label(ctx, ctx.plainPath);
  const encLabel = label(ctx, ctx.encryptedPath);
  const syncFlag: SyncFlag = opts.syncFlag ?? '--sync-from';

  if (!ctx.encryptedExists && !ctx.plainExists) {
    if (!opts.allowCreate) {
      throw new SecretError(
        `No env file for '${ctx.stage}' found from ${ctx.cwd} up to the project root.`,
        ExitCode.FILE_ERROR
      );
    }
    const { passphrase, pendingEnvrc } = await resolvePassphrase(
      ctx,
      rawOptions,
      true
    );
    return {
      ctx,
      passphrase,
      content: '',
      mirrorPlain: false,
      created: true,
      pendingEnvrc,
    };
  }

  if (!ctx.encryptedExists) {
    CliUtils.warning(`${plainLabel} exists but has no encrypted copy.`);
    let agree = opts.side === 'plain';
    if (!agree && opts.side === undefined && InteractiveUtils.isInteractive()) {
      agree = await InteractiveUtils.confirmOperation(
        `Encrypt ${plainLabel} to ${encLabel} and continue?`,
        true
      );
      if (!agree) {
        throw new SecretError(
          'Cancelled — nothing was changed.',
          ExitCode.USER_CANCELLED
        );
      }
    }
    if (!agree) {
      throw new SecretError(
        `Encrypt it first with "envx encrypt -e ${ctx.stage}", or pass ${syncFlag} plain.`,
        ExitCode.INVALID_ARGS
      );
    }
    const { passphrase, pendingEnvrc } = await resolvePassphrase(
      ctx,
      rawOptions,
      true
    );
    const content = await fs.readFile(ctx.plainPath, 'utf-8');
    return {
      ctx,
      passphrase,
      content,
      mirrorPlain: true,
      created: false,
      pendingSync: 'encrypt-plain',
      pendingEnvrc,
    };
  }

  const { passphrase } = await resolvePassphrase(ctx, rawOptions, false);
  const encrypted = decryptOrThrow(ctx, passphrase);

  if (!ctx.plainExists) {
    return {
      ctx,
      passphrase,
      content: encrypted,
      mirrorPlain: false,
      created: false,
    };
  }

  const plain = await fs.readFile(ctx.plainPath, 'utf-8');
  if (plain === encrypted) {
    return {
      ctx,
      passphrase,
      content: encrypted,
      mirrorPlain: true,
      created: false,
    };
  }

  const { direction, content } = await chooseSyncDirection(
    ctx,
    plain,
    encrypted,
    opts.side,
    syncFlag
  );
  return {
    ctx,
    passphrase,
    content,
    mirrorPlain: true,
    created: false,
    pendingSync: direction,
  };
}

function reportSync(ctx: StageContext, pendingSync?: PendingSync): void {
  if (!pendingSync) {
    return;
  }
  const plainLabel = label(ctx, ctx.plainPath);
  const encLabel = label(ctx, ctx.encryptedPath);
  if (pendingSync === 'encrypt-plain') {
    CliUtils.success(`Encrypted ${plainLabel} to ${encLabel}`);
  } else if (pendingSync === 'plain') {
    CliUtils.success(`Re-encrypted ${encLabel} from ${plainLabel}`);
  } else {
    CliUtils.success(`Overwrote ${plainLabel} from ${encLabel}`);
  }
}

async function commitSync(vault: Vault): Promise<void> {
  const { ctx, pendingSync } = vault;
  if (!pendingSync) {
    return;
  }
  if (pendingSync === 'encrypt-plain' || pendingSync === 'plain') {
    await encryptOrThrow(ctx, vault.content, vault.passphrase);
  } else {
    await fs.writeFile(ctx.plainPath, vault.content, 'utf-8');
  }
  if (vault.pendingEnvrc) {
    await appendEnvrcSecret(
      ctx,
      vault.pendingEnvrc.varName,
      vault.pendingEnvrc.value
    );
  }
  if (pendingSync === 'encrypt-plain') {
    await ensureGitignore(ctx);
  }
  reportSync(ctx, pendingSync);
}

async function saveVault(vault: Vault, content: string): Promise<void> {
  const { ctx } = vault;
  await encryptOrThrow(ctx, content, vault.passphrase);
  if (vault.mirrorPlain) {
    await fs.writeFile(ctx.plainPath, content, 'utf-8');
  }
  if (vault.pendingEnvrc) {
    await appendEnvrcSecret(
      ctx,
      vault.pendingEnvrc.varName,
      vault.pendingEnvrc.value
    );
  }
  if (vault.created) {
    CliUtils.success(`Created ${label(ctx, ctx.encryptedPath)}`);
    await ensureGitignore(ctx);
  } else if (vault.pendingSync === 'encrypt-plain') {
    await ensureGitignore(ctx);
  }
  reportSync(ctx, vault.pendingSync);
}

function reportMirror(vault: Vault): void {
  if (vault.mirrorPlain) {
    CliUtils.info(
      `Plaintext ${label(vault.ctx, vault.ctx.plainPath)} was updated to match. ` +
        'Delete it to keep secrets encrypted-only.'
    );
  }
}

async function readStdinValue(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks)
    .toString('utf-8')
    .replace(/\r?\n$/, '');
}

function validate(rawOptions: RawSecretOptions, name?: string) {
  try {
    return parseOptions(rawOptions, name);
  } catch (error) {
    throw new SecretError(
      error instanceof Error ? error.message : String(error),
      ExitCode.INVALID_ARGS
    );
  }
}

function parseOptions(rawOptions: RawSecretOptions, name?: string) {
  return validateSecretOptions({
    name,
    environment: rawOptions.environment,
    passphrase: rawOptions.passphrase,
    cwd: rawOptions.cwd,
    stdin: rawOptions.stdin,
    force: rawOptions.force,
    yes: rawOptions.yes,
    syncFrom: rawOptions.syncFrom,
    from: rawOptions.from,
  });
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function requireEditableEntry(content: string, name: string): void {
  if (!SecretUtils.canEdit(content, name)) {
    throw new SecretError(
      `Could not safely locate the full definition of ${name}. Fix the dotenv syntax before retrying.`,
      ExitCode.FILE_ERROR
    );
  }
}

export async function executeSecretSet(
  name: string,
  rawOptions: RawSecretOptions
): Promise<void> {
  const options = validate(rawOptions, name);
  requireGpg();

  const ctx = await resolveStageContext(rawOptions, {
    allowNew: true,
    message: `Select environment to set ${name} in:`,
  });

  if (!options.stdin && !InteractiveUtils.isInteractive()) {
    throw new SecretError(
      `No value given and this shell is not interactive. Run "envx secret set ${name} -e ${ctx.stage}" in your own terminal to type the value, ` +
        'or pipe in a generated value with --stdin. Never paste a real secret into a command line or an AI chat.',
      ExitCode.INVALID_ARGS
    );
  }

  const vault = await openVault(ctx, rawOptions, {
    allowCreate: true,
    side: options.syncFrom,
  });

  requireEditableEntry(vault.content, name);
  const exists = SecretUtils.listKeys(vault.content).includes(name);
  if (exists && !options.force) {
    if (!InteractiveUtils.isInteractive()) {
      throw new SecretError(
        `${name} already exists in ${ctx.stage}. Pass --force to overwrite.`,
        ExitCode.INVALID_ARGS
      );
    }
    const overwrite = await InteractiveUtils.confirmOperation(
      `${name} already exists in ${ctx.stage}. Overwrite?`,
      false
    );
    if (!overwrite) {
      throw new SecretError(
        'Cancelled — nothing was changed.',
        ExitCode.USER_CANCELLED
      );
    }
  }

  const value = options.stdin
    ? await readStdinValue()
    : await InteractiveUtils.promptSecretValue(name);

  if (value === '') {
    throw new SecretError('Value cannot be empty', ExitCode.INVALID_ARGS);
  }

  const encoded = SecretUtils.encodeValue(value);
  if (encoded === null) {
    throw new SecretError(
      'This value cannot be stored safely in a .env file (unsupported mix of quotes, backslashes, and newlines).',
      ExitCode.INVALID_ARGS
    );
  }

  await saveVault(vault, SecretUtils.upsertEntry(vault.content, name, encoded));
  CliUtils.success(
    `${exists ? 'Updated' : 'Set'} ${chalk.cyan(name)} in ${CliUtils.formatEnvironment(ctx.stage)} (${label(ctx, ctx.encryptedPath)})`
  );
  reportMirror(vault);
}

export async function executeSecretRemove(
  name: string,
  rawOptions: RawSecretOptions
): Promise<void> {
  const options = validate(rawOptions, name);
  requireGpg();

  const ctx = await resolveStageContext(rawOptions, {
    allowNew: false,
    message: `Select environment to remove ${name} from:`,
  });
  const vault = await openVault(ctx, rawOptions, {
    allowCreate: false,
    side: options.syncFrom,
  });

  requireEditableEntry(vault.content, name);
  if (!SecretUtils.listKeys(vault.content).includes(name)) {
    CliUtils.warning(
      `${name} is not set in ${ctx.stage} (${label(ctx, ctx.encryptedPath)}).`
    );
    return;
  }

  if (!options.yes) {
    if (!InteractiveUtils.isInteractive()) {
      throw new SecretError(
        'Pass --yes to remove without the typed confirmation in non-interactive shells.',
        ExitCode.INVALID_ARGS
      );
    }
    const confirmed = await InteractiveUtils.confirmByTyping(
      name,
      `Remove ${name} from ${ctx.stage}?`
    );
    if (!confirmed) {
      throw new SecretError(
        'Confirmation did not match — nothing was removed.',
        ExitCode.USER_CANCELLED
      );
    }
  }

  const { content, removed } = SecretUtils.removeEntry(vault.content, name);
  if (removed === 0) {
    throw new SecretError(
      `Could not locate the line defining ${name}; edit the file manually.`,
      ExitCode.GENERAL_ERROR
    );
  }

  await saveVault(vault, content);
  CliUtils.success(
    `Removed ${chalk.cyan(name)} from ${CliUtils.formatEnvironment(ctx.stage)} (${label(ctx, ctx.encryptedPath)})`
  );
  reportMirror(vault);
}

interface StageListing {
  stage: string;
  file: string;
  keys: string[] | null;
  notes: string[];
}

export async function listStage(
  ctx: StageContext,
  rawOptions: RawSecretOptions,
  strict: boolean = false
): Promise<StageListing> {
  const listing: StageListing = {
    stage: ctx.stage,
    file: label(ctx, ctx.encryptedExists ? ctx.encryptedPath : ctx.plainPath),
    keys: null,
    notes: [],
  };

  if (!ctx.encryptedExists) {
    listing.keys = SecretUtils.listKeys(
      await fs.readFile(ctx.plainPath, 'utf-8')
    );
    listing.notes.push(chalk.yellow('plaintext only — not encrypted'));
    return listing;
  }

  let passphrase: string;
  if (strict) {
    ({ passphrase } = await resolvePassphrase(ctx, rawOptions, false));
  } else {
    try {
      ({ passphrase } = await resolvePassphrase(ctx, rawOptions, false));
    } catch {
      listing.notes.push(chalk.gray('locked — no passphrase available'));
      return listing;
    }
  }

  let encrypted: string;
  if (strict) {
    encrypted = decryptOrThrow(ctx, passphrase);
  } else {
    const result = ExecUtils.decryptFileToString(ctx.encryptedPath, passphrase);
    if (!result.success) {
      listing.notes.push(chalk.red('could not decrypt (wrong passphrase?)'));
      return listing;
    }
    encrypted = result.content ?? '';
  }

  listing.keys = SecretUtils.listKeys(encrypted);

  if (ctx.plainExists) {
    const plain = await fs.readFile(ctx.plainPath, 'utf-8');
    if (plain !== encrypted) {
      listing.notes.push(
        chalk.yellow(
          `${label(ctx, ctx.plainPath)} differs — run "envx secret sync -e ${ctx.stage}"`
        )
      );
    }
  }

  return listing;
}

export async function executeSecretList(
  rawOptions: RawSecretOptions
): Promise<void> {
  validate(rawOptions);
  requireGpg();

  const cwd = path.resolve(rawOptions.cwd || ExecUtils.getCurrentDir());
  const root = (await FileUtils.findProjectRoot(cwd)) ?? cwd;
  const singleStage = Boolean(rawOptions.environment);

  const stages = singleStage
    ? [String(rawOptions.environment)]
    : await collectStages(cwd, root);

  const listings: StageListing[] = [];
  for (const stage of stages) {
    const location = await FileUtils.resolveStageDirUpward(stage, cwd);
    const ctx: StageContext = { stage, cwd, root, ...location };
    if (!ctx.encryptedExists && !ctx.plainExists) {
      if (singleStage) {
        throw new SecretError(
          `No env file for '${stage}' found from ${cwd} up to the project root.`,
          ExitCode.FILE_ERROR
        );
      }
      continue;
    }
    listings.push(await listStage(ctx, rawOptions, singleStage));
  }

  CliUtils.header('Secrets');

  if (listings.length === 0) {
    CliUtils.info(
      'No environment files found. Use "envx secret set <NAME> -e <stage>" to create one.'
    );
    return;
  }

  if (listings.length === 1) {
    const [only] = listings;
    console.log(
      `${CliUtils.formatEnvironment(only.stage)}  ${chalk.gray(only.file)}`
    );
    for (const note of only.notes) {
      console.log(`  ${note}`);
    }
    if (only.keys) {
      if (only.keys.length === 0) {
        console.log(chalk.gray('  (no variables)'));
      }
      for (const key of only.keys) {
        console.log(`  ${key}`);
      }
      console.log();
      CliUtils.info(`${only.keys.length} variable(s)`);
    }
    return;
  }

  const allKeys = [
    ...new Set(listings.flatMap(listing => listing.keys ?? [])),
  ].sort();
  const rows = allKeys.map(key => [
    chalk.cyan(key),
    ...listings.map(listing => {
      if (!listing.keys) {
        return chalk.gray('?');
      }
      return listing.keys.includes(key) ? chalk.green('✓') : chalk.gray('—');
    }),
  ]);
  CliUtils.printTable(
    ['Variable', ...listings.map(listing => listing.stage)],
    rows
  );

  console.log();
  for (const listing of listings) {
    const count = listing.keys ? `${listing.keys.length} variable(s)` : '';
    console.log(
      `${CliUtils.formatEnvironment(listing.stage)}  ${chalk.gray(listing.file)}  ${count}`
    );
    for (const note of listing.notes) {
      console.log(`  ${note}`);
    }
  }
}

export async function executeSecretSync(
  rawOptions: RawSecretOptions
): Promise<void> {
  const options = validate(rawOptions);
  requireGpg();

  const ctx = await resolveStageContext(rawOptions, {
    allowNew: false,
    message: 'Select environment to sync:',
  });

  if (!ctx.encryptedExists && !ctx.plainExists) {
    throw new SecretError(
      `No env file for '${ctx.stage}' found from ${ctx.cwd} up to the project root.`,
      ExitCode.FILE_ERROR
    );
  }

  if (!ctx.plainExists) {
    CliUtils.info(
      `Only ${label(ctx, ctx.encryptedPath)} exists — nothing to sync.`
    );
    return;
  }

  const vault = await openVault(ctx, rawOptions, {
    allowCreate: false,
    side: options.from,
    syncFlag: '--from',
  });
  if (!vault.pendingSync) {
    CliUtils.success(
      `${label(ctx, ctx.plainPath)} and ${label(ctx, ctx.encryptedPath)} are already in sync.`
    );
    return;
  }
  await commitSync(vault);
}
