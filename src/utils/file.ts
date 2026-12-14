import crypto from 'crypto';
import * as dotenv from 'dotenv';
import { expand } from 'dotenv-expand';
import fastGlob from 'fast-glob';
import fs from 'fs-extra';
import { replace } from 'lodash';
import path from 'path';
import { envxrcFileConfigSchema } from '../schemas';
import {
  EnvFile,
  EnvrcConfig,
  EnvxrcConfig,
  FileOperationResult,
  RegisteredFile,
} from '../types';
import { ExecUtils } from './exec';

export class FileUtils {
  static readonly FILES_SECRET_NAME = 'FILES_SECRET';
  static readonly DEFAULT_IGNORE_PATTERNS = ['example', 'sample', 'template'];
  static readonly DEFAULT_EXCLUDE_DIRS = [
    'node_modules',
    '.git',
    'dist',
    '.next',
    '.turbo',
    '.output',
    '.nuxt',
    '.cache',
    'build',
    'coverage',
    '.svelte-kit',
  ];

  /**
   * Read .envxrc config file
   */
  static async readEnvxrc(cwd: string): Promise<EnvxrcConfig> {
    const envxrcPath = path.join(cwd, '.envxrc');

    if (!(await this.fileExists(envxrcPath))) {
      return {};
    }

    try {
      const content = await fs.readFile(envxrcPath, 'utf-8');
      const parsed = JSON.parse(content);
      return envxrcFileConfigSchema.parse(parsed);
    } catch {
      // An invalid .envxrc silently disabling ignore patterns and the
      // files registry is dangerous — warn once per path per process.
      if (!this.warnedInvalidEnvxrc.has(envxrcPath)) {
        this.warnedInvalidEnvxrc.add(envxrcPath);
        console.warn(
          `Warning: ${envxrcPath} is invalid (bad JSON or schema) — ` +
            'falling back to defaults. Fix it or run "envx config reset".'
        );
      }
      return {};
    }
  }

  /** Paths already warned about in readEnvxrc (avoid repeat spam). */
  private static warnedInvalidEnvxrc = new Set<string>();

  /**
   * Write .envxrc config file
   */
  static async writeEnvxrc(
    cwd: string,
    config: EnvxrcConfig
  ): Promise<FileOperationResult> {
    const envxrcPath = path.join(cwd, '.envxrc');

    try {
      await fs.writeFile(
        envxrcPath,
        `${JSON.stringify(config, null, 2)}\n`,
        'utf-8'
      );

      return {
        success: true,
        message: 'Successfully wrote .envxrc file',
        filePath: envxrcPath,
      };
    } catch (error) {
      return {
        success: false,
        message: `Failed to write .envxrc file: ${error}`,
        filePath: envxrcPath,
        error: error as Error,
      };
    }
  }

  /**
   * Merge partial config into the nearest existing `.envxrc`.
   *
   * Walks upward from `cwd` via findEnvxrcUpward. If a file is found,
   * writes the merged result to that ancestor (so `envx config …` from a
   * monorepo subdirectory edits the root config, not a package-local
   * shadow). Falls back to creating `.envxrc` in `cwd` only when no
   * ancestor has one (greenfield behavior).
   */
  static async mergeEnvxrc(
    cwd: string,
    partial: Partial<EnvxrcConfig>
  ): Promise<FileOperationResult> {
    const targetDir = (await this.findEnvxrcUpward(cwd)) ?? cwd;
    const existing = await this.readEnvxrc(targetDir);
    const merged: EnvxrcConfig = { ...existing, ...partial };
    return this.writeEnvxrc(targetDir, merged);
  }

  /**
   * Get ignore patterns from the nearest `.envxrc` (walking upward) or
   * defaults. An explicit empty array in `.envxrc.ignore` is respected
   * as the "disable filtering" escape hatch.
   */
  static async getIgnorePatterns(cwd: string): Promise<string[]> {
    const dir = await this.findEnvxrcUpward(cwd);
    if (dir === null) {
      return this.DEFAULT_IGNORE_PATTERNS;
    }
    const config = await this.readEnvxrc(dir);
    return config.ignore ?? this.DEFAULT_IGNORE_PATTERNS;
  }

  /**
   * Get excluded directories from the nearest `.envxrc` (walking upward)
   * or defaults.
   */
  static async getExcludeDirs(cwd: string): Promise<string[]> {
    const dir = await this.findEnvxrcUpward(cwd);
    if (dir === null) {
      return this.DEFAULT_EXCLUDE_DIRS;
    }
    const config = await this.readEnvxrc(dir);
    return config.excludeDirs ?? this.DEFAULT_EXCLUDE_DIRS;
  }

  /**
   * Find all .env files for a specific environment
   */
  static async findEnvFiles(
    environment: string,
    cwd: string
  ): Promise<EnvFile[]> {
    const pattern = `**/.env.${environment}`;
    const encryptedPattern = `**/.env.${environment}.gpg`;
    const excludeDirs = await this.getExcludeDirs(cwd);
    const ignore = excludeDirs.map(dir => `**/${dir}/**`);

    const [envFiles, encryptedFiles] = await Promise.all([
      fastGlob(pattern, { cwd, dot: true, ignore }),
      fastGlob(encryptedPattern, { cwd, dot: true, ignore }),
    ]);

    const results: EnvFile[] = [];

    // Add regular env files
    for (const filePath of envFiles) {
      results.push({
        path: path.join(cwd, filePath),
        stage: environment,
        encrypted: false,
        exists: true,
      });
    }

    // Add encrypted env files
    for (const filePath of encryptedFiles) {
      const decryptedPath = replace(filePath, '.gpg', '');
      results.push({
        path: path.join(cwd, decryptedPath),
        stage: environment,
        encrypted: true,
        exists: true,
      });
    }

    return results;
  }

  /**
   * Find all environments in the project
   * @param ignorePatterns - patterns to filter out (case-insensitive exact match).
   *   undefined = load from .envxrc or use defaults.
   *   [] = no filtering (escape hatch).
   */
  static async findAllEnvironments(
    cwd: string,
    ignorePatterns?: string[]
  ): Promise<string[]> {
    const pattern = '**/.env.*';
    const excludeDirs = await this.getExcludeDirs(cwd);
    const ignore = excludeDirs.map(dir => `**/${dir}/**`);
    const files = await fastGlob(pattern, { cwd, dot: true, ignore });

    const environments = new Set<string>();

    for (const file of files) {
      const basename = path.basename(file);
      const match = basename.match(/^\.env\.([^.]+)(\.gpg)?$/);
      if (match && match[1]) {
        environments.add(match[1]);
      }
    }

    // Resolve ignore patterns
    const patterns =
      ignorePatterns !== undefined
        ? ignorePatterns
        : await this.getIgnorePatterns(cwd);

    // Filter out ignored environments
    const filtered = Array.from(environments).filter(
      env => !patterns.some(p => p.toLowerCase() === env.toLowerCase())
    );

    return filtered.sort();
  }

  /**
   * Resolve the env file for a stage, looking ONLY in cwd (no recursion).
   *
   * Returns the encrypted variant if both plain and encrypted exist.
   * Returns null if neither exists.
   */
  static async resolveStageFile(
    stage: string,
    cwd: string
  ): Promise<{ path: string; encrypted: boolean } | null> {
    const encryptedPath = path.join(cwd, `.env.${stage}.gpg`);
    const plainPath = path.join(cwd, `.env.${stage}`);

    if (await this.fileExists(encryptedPath)) {
      return { path: encryptedPath, encrypted: true };
    }
    if (await this.fileExists(plainPath)) {
      return { path: plainPath, encrypted: false };
    }
    return null;
  }

  /**
   * Resolve the directory that owns a stage's env file: walk upward from
   * `cwd` to the project root and return the first directory holding
   * `.env.<stage>.gpg` or `.env.<stage>`. A package-local file in a
   * monorepo therefore wins over the root one.
   *
   * When no directory has the file, `dir` falls back to the project root
   * (or `cwd` when there is no root) — the place a new file should go.
   */
  static async resolveStageDirUpward(
    stage: string,
    cwd: string
  ): Promise<{
    dir: string;
    encryptedPath: string;
    plainPath: string;
    encryptedExists: boolean;
    plainExists: boolean;
  }> {
    const start = path.resolve(cwd);
    const root = await this.findProjectRoot(start);
    const describe = async (dir: string) => {
      const encryptedPath = path.join(dir, `.env.${stage}.gpg`);
      const plainPath = path.join(dir, `.env.${stage}`);
      return {
        dir,
        encryptedPath,
        plainPath,
        encryptedExists: await this.fileExists(encryptedPath),
        plainExists: await this.fileExists(plainPath),
      };
    };

    let current = start;
    for (;;) {
      const found = await describe(current);
      if (found.encryptedExists || found.plainExists) {
        return found;
      }
      const parent = path.dirname(current);
      if (root === null || current === root || parent === current) {
        break;
      }
      current = parent;
    }

    return describe(root ?? start);
  }

  /**
   * Like resolveStageFile, but walks upward to the project root (see
   * resolveStageDirUpward). Prefers the encrypted variant.
   */
  static async resolveStageFileUpward(
    stage: string,
    cwd: string
  ): Promise<{ path: string; encrypted: boolean } | null> {
    const found = await this.resolveStageDirUpward(stage, cwd);
    if (found.encryptedExists) {
      return { path: found.encryptedPath, encrypted: true };
    }
    if (found.plainExists) {
      return { path: found.plainPath, encrypted: false };
    }
    return null;
  }

  /**
   * Check if file exists
   */
  static async fileExists(filePath: string): Promise<boolean> {
    try {
      const stat = await fs.stat(filePath);
      return stat.isFile();
    } catch {
      return false;
    }
  }

  /**
   * Returns true if `fs.stat` succeeds on the given path, regardless of
   * entry type (file OR directory). Used by findProjectRoot to detect
   * `.git` which may be a directory (normal repo) or a file (submodule).
   *
   * Distinct from fileExists(), which rejects directories.
   */
  private static async entryExists(entryPath: string): Promise<boolean> {
    try {
      await fs.stat(entryPath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Walk upward from `cwd` returning the first ancestor (or `cwd` itself)
   * that contains any of `.envrc`, `.envxrc`, or `.git`. Returns `null` if
   * the walk reaches the filesystem root without finding a marker.
   *
   * Used to determine the "project root" for config discovery in monorepos.
   * Not aware of symlinks — the input is resolved once via path.resolve and
   * then walked as-given (no fs.realpath on each step).
   */
  static async findProjectRoot(cwd: string): Promise<string | null> {
    const markers = ['.envrc', '.envxrc', '.git'];
    let current = path.resolve(cwd);

    for (;;) {
      for (const marker of markers) {
        if (await this.entryExists(path.join(current, marker))) {
          return current;
        }
      }

      const parent = path.dirname(current);
      if (parent === current) {
        // Hit the filesystem root (POSIX '/' or Windows 'C:\\').
        return null;
      }
      current = parent;
    }
  }

  /**
   * Walk upward from `cwd` and return the directory containing the nearest
   * `.envrc`. Returns `null` if the project root (as determined by
   * findProjectRoot) does not contain `.envrc`, or if no project root is
   * found at all.
   *
   * Callers should fall back to their existing no-config path when this
   * returns null (e.g., prompt for passphrase interactively).
   */
  static async findEnvrcUpward(cwd: string): Promise<string | null> {
    const root = await this.findProjectRoot(cwd);
    if (root === null) {
      return null;
    }
    const envrcExists = await this.fileExists(path.join(root, '.envrc'));
    return envrcExists ? root : null;
  }

  /**
   * Walk upward from `cwd` and return the directory containing the nearest
   * `.envxrc`. Returns `null` if the project root does not contain
   * `.envxrc`, or if no project root is found at all.
   *
   * Callers should fall back to defaults when this returns null.
   */
  static async findEnvxrcUpward(cwd: string): Promise<string | null> {
    const root = await this.findProjectRoot(cwd);
    if (root === null) {
      return null;
    }
    const envxrcExists = await this.fileExists(path.join(root, '.envxrc'));
    return envxrcExists ? root : null;
  }

  /**
   * Read the registered-files list from the nearest `.envxrc` (upward
   * walk). Returns the directory holding the registry — which is also the
   * base for resolving entry paths — plus the entries. When no `.envxrc`
   * exists anywhere, root falls back to `cwd` and entries are empty.
   */
  static async getRegisteredFiles(
    cwd: string
  ): Promise<{ root: string; entries: RegisteredFile[] }> {
    const dir = await this.findEnvxrcUpward(cwd);
    if (dir === null) {
      return { root: cwd, entries: [] };
    }
    const config = await this.readEnvxrc(dir);
    return { root: dir, entries: config.files ?? [] };
  }

  /**
   * Resolve a user-supplied path against `cwd` and re-base it relative to
   * `root`, normalized to POSIX separators. Throws when the result would
   * escape the root (or is the root itself) — registry paths must stay
   * inside the project.
   */
  static rebaseToRoot(inputPath: string, cwd: string, root: string): string {
    const abs = path.resolve(cwd, inputPath);
    const rel = path.relative(root, abs);
    // Escape iff the first segment is exactly '..' — a plain
    // startsWith('..') would false-reject legal names like '..archive'.
    const escapes = rel.split(path.sep)[0] === '..';
    if (rel === '' || escapes || path.isAbsolute(rel)) {
      throw new Error(
        `Path must stay inside the project root (${root}): ${inputPath}`
      );
    }
    return rel.split(path.sep).join('/');
  }

  /**
   * Append registered-file ignore rules to .gitignore under an
   * "# EnvX files" section: the plaintext path plus !<path>.gpg so the
   * encrypted sibling stays committable. Exact-line dedupe (substring
   * matching would treat "!a.json.gpg" as covering "a.json").
   */
  static async addFilesToGitignore(
    cwd: string,
    relPaths: string[]
  ): Promise<FileOperationResult> {
    const gitignorePath = path.join(cwd, '.gitignore');

    try {
      let existingContent = '';
      if (await this.fileExists(gitignorePath)) {
        existingContent = await fs.readFile(gitignorePath, 'utf-8');
      }

      const existingLines = new Set(
        existingContent.split('\n').map(line => line.trim())
      );

      const missing: string[] = [];
      for (const rel of relPaths) {
        for (const line of [rel, `!${rel}.gpg`]) {
          if (!existingLines.has(line)) {
            missing.push(line);
          }
        }
      }

      if (missing.length === 0) {
        return {
          success: true,
          message: '.gitignore already contains EnvX file patterns',
          filePath: gitignorePath,
        };
      }

      let newContent: string;
      const header = '# EnvX files';
      if (existingLines.has(header)) {
        // Section exists — insert missing lines right after the header
        // instead of appending a duplicate section.
        const lines = existingContent.split('\n');
        const headerIndex = lines.findIndex(line => line.trim() === header);
        lines.splice(headerIndex + 1, 0, ...missing);
        newContent = lines.join('\n');
        if (!newContent.endsWith('\n')) {
          newContent += '\n';
        }
      } else {
        newContent = existingContent.trim();
        newContent +=
          (newContent ? '\n\n' : '') + [header, ...missing].join('\n');
        newContent += '\n';
      }

      await fs.writeFile(gitignorePath, newContent, 'utf-8');

      return {
        success: true,
        message: `Added ${missing.length} pattern(s) to .gitignore`,
        filePath: gitignorePath,
      };
    } catch (error) {
      return {
        success: false,
        message: `Failed to update .gitignore: ${error}`,
        filePath: gitignorePath,
        error: error as Error,
      };
    }
  }

  /**
   * Read the nearest `.envrc` by walking upward from `cwd` via
   * findEnvrcUpward. Returns parsed key/value pairs.
   *
   * Returns an empty object if no `.envrc` is found anywhere along the
   * walk — callers can treat this exactly like "no .envrc in cwd", which
   * is the existing contract for readEnvrc.
   */
  static async readEnvrcNearest(cwd: string): Promise<EnvrcConfig> {
    const dir = await this.findEnvrcUpward(cwd);
    if (dir === null) {
      return {};
    }
    return this.readEnvrc(dir);
  }

  /**
   * Create backup of a file
   */
  static async createBackup(filePath: string): Promise<string> {
    const timestamp = Date.now();
    const random = Math.random().toString(36).substring(2, 8);
    const backupPath = `${filePath}.backup.${timestamp}.${random}`;
    await fs.copy(filePath, backupPath);
    return backupPath;
  }

  /**
   * Remove backup file
   */
  static async removeBackup(backupPath: string): Promise<void> {
    if (await this.fileExists(backupPath)) {
      await fs.remove(backupPath);
    }
  }

  /**
   * Get file hash for comparison
   */
  static async getFileHash(filePath: string): Promise<string> {
    const fileBuffer = await fs.readFile(filePath);
    return crypto.createHash('md5').update(fileBuffer).digest('hex');
  }

  /**
   * Compare two files by hash
   */
  static async filesAreIdentical(
    file1: string,
    file2: string
  ): Promise<boolean> {
    if (!(await this.fileExists(file1)) || !(await this.fileExists(file2))) {
      return false;
    }

    const [hash1, hash2] = await Promise.all([
      this.getFileHash(file1),
      this.getFileHash(file2),
    ]);

    return hash1 === hash2;
  }

  /**
   * Load an env source (plain or encrypted) into a parsed key/value map.
   *
   * For encrypted sources, a passphrase must be supplied. Decryption
   * happens in-memory via ExecUtils.decryptFileToString — nothing is
   * ever written to disk.
   */
  static async loadEnvSource(
    source: { path: string; encrypted: boolean },
    passphrase?: string
  ): Promise<Record<string, string>> {
    let content: string;

    if (source.encrypted) {
      if (!passphrase) {
        throw new Error(
          `Cannot load encrypted source ${source.path}: passphrase is required`
        );
      }
      const result = ExecUtils.decryptFileToString(source.path, passphrase);
      if (!result.success) {
        throw new Error(
          `Decryption failed for ${source.path}: ${result.error ?? 'unknown error'}`
        );
      }
      content = result.content ?? '';
    } else {
      content = await fs.readFile(source.path, 'utf-8');
    }

    return this.parseEnvContent(content);
  }

  /**
   * Read .envrc file and parse it
   */
  static async readEnvrc(cwd: string): Promise<EnvrcConfig> {
    const envrcPath = path.join(cwd, '.envrc');

    if (!(await this.fileExists(envrcPath))) {
      return {};
    }

    try {
      const content = await fs.readFile(envrcPath, 'utf-8');
      const config: EnvrcConfig = {};

      // Parse simple export statements
      const lines = content.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('export ')) {
          const exportStatement = trimmed.substring(7);
          const [key, ...valueParts] = exportStatement.split('=');
          if (key && valueParts.length > 0) {
            let value = valueParts.join('=');
            // Decode the shell-safe literal written by `secret`. Keep the
            // existing handling for other simple export statements.
            if (/^'[^']*'(?:\\''[^']*')*$/.test(value)) {
              value = value.slice(1, -1).replace(/'\\''/g, "'");
            } else {
              value = value.replace(/^["']|["']$/g, '');
            }
            config[key.trim()] = value;
          }
        }
      }

      return config;
    } catch (error) {
      console.warn(`Warning: Could not read .envrc file: ${error}`);
      return {};
    }
  }

  /**
   * Parse .env-style content into a key/value map.
   *
   * Runs dotenv.parse for tokenisation, then dotenv-expand for ${VAR} /
   * ${VAR:-default} expansion. Expansion reads from process.env but is
   * given a COPY so real process.env is never mutated.
   *
   * Does not support command substitution ($(...)) — intentionally.
   */
  static parseEnvContent(content: string): Record<string, string> {
    const parsed = dotenv.parse(content);
    // Pass a throwaway copy so dotenv-expand's in-place writes to processEnv
    // don't leak into the real environment. Reading still sees current vars.
    // Exclude keys already defined in parsed so dotenv-expand cannot
    // clobber file values with process.env values (dotenv-expand gives
    // processEnv precedence over parsed when override is not set).
    const processEnvCopy: Record<string, string> = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] =>
          entry[1] !== undefined && !(entry[0] in parsed)
      )
    );
    expand({ parsed, processEnv: processEnvCopy });
    return parsed;
  }

  /** Quote a literal to round-trip through .envrc and the shell. */
  static quoteEnvrcValue(value: string): string {
    if (/[\r\n\0]/.test(value)) {
      throw new Error('A .envrc passphrase must fit on one line.');
    }
    return /["$`\\]/.test(value)
      ? `'${value.replace(/'/g, "'\\''")}'`
      : `"${value}"`;
  }

  /** Write .envrc file. */
  static async writeEnvrc(
    cwd: string,
    config: EnvrcConfig
  ): Promise<FileOperationResult> {
    const envrcPath = path.join(cwd, '.envrc');

    try {
      const lines = ['# Environment secrets generated by envx', ''];

      for (const [key, value] of Object.entries(config)) {
        lines.push(`export ${key}=${this.quoteEnvrcValue(value)}`);
      }

      lines.push(''); // End with newline

      await fs.writeFile(envrcPath, lines.join('\n'), {
        encoding: 'utf-8',
        mode: 0o600,
      });

      return {
        success: true,
        message: 'Successfully wrote .envrc file',
        filePath: envrcPath,
      };
    } catch (error) {
      return {
        success: false,
        message: `Failed to write .envrc file: ${error}`,
        filePath: envrcPath,
        error: error as Error,
      };
    }
  }

  /**
   * Create a template .env file
   */
  static async createEnvTemplate(
    filePath: string,
    template?: string
  ): Promise<FileOperationResult> {
    try {
      let content = '';

      if (template && (await this.fileExists(template))) {
        // Use provided template file
        content = await fs.readFile(template, 'utf-8');
      } else {
        // Create basic template
        content = [
          '# Environment variables',
          '# Add your environment-specific variables here',
          '',
          '# Example:',
          '# DATABASE_URL=',
          '# API_KEY=',
          '# DEBUG=false',
          '',
        ].join('\n');
      }

      await fs.writeFile(filePath, content, 'utf-8');

      return {
        success: true,
        message: `Successfully created .env file`,
        filePath,
      };
    } catch (error) {
      return {
        success: false,
        message: `Failed to create .env file: ${error}`,
        filePath,
        error: error as Error,
      };
    }
  }

  /**
   * Generate a random secret
   */
  static generateRandomSecret(length: number = 32): string {
    return crypto.randomBytes(length).toString('hex');
  }

  /**
   * Generate stage secret variable name
   */
  static generateSecretVariableName(stage: string): string {
    return `${stage.toUpperCase()}_SECRET`;
  }

  /**
   * Ensure directory exists
   */
  static async ensureDir(dirPath: string): Promise<void> {
    await fs.ensureDir(dirPath);
  }

  /**
   * Get relative path from cwd
   */
  static getRelativePath(absolutePath: string, cwd: string): string {
    return path.relative(cwd, absolutePath);
  }

  /**
   * Validate environment name
   */
  static isValidEnvironmentName(name: string): boolean {
    // Allow alphanumeric, hyphens, underscores
    return /^[a-zA-Z0-9_-]+$/.test(name);
  }

  /**
   * Get encrypted file path
   */
  static getEncryptedPath(filePath: string): string {
    return `${filePath}.gpg`;
  }

  /**
   * Get decrypted file path
   */
  static getDecryptedPath(encryptedPath: string): string {
    return replace(encryptedPath, '.gpg', '');
  }

  /**
   * Check if path is encrypted file
   */
  static isEncryptedFile(filePath: string): boolean {
    return filePath.endsWith('.gpg');
  }

  /**
   * Get file stats
   */
  static async getFileStats(
    filePath: string
  ): Promise<{ size: number; mtime: Date }> {
    const stats = await fs.stat(filePath);
    return {
      size: stats.size,
      mtime: stats.mtime,
    };
  }

  /**
   * Update .gitignore with smart EnvX patterns
   */
  static async updateGitignore(cwd: string): Promise<FileOperationResult> {
    const gitignorePath = path.join(cwd, '.gitignore');

    const envPatterns = ['.env.*', '!.env.example', '!.env.*.gpg'];
    const secretPatterns = ['.envrc'];

    try {
      let existingContent = '';
      if (await this.fileExists(gitignorePath)) {
        existingContent = await fs.readFile(gitignorePath, 'utf-8');
      }

      // Check which patterns are missing
      const missingEnvPatterns = envPatterns.filter(
        pattern => !existingContent.includes(pattern)
      );
      const missingSecretPatterns = secretPatterns.filter(
        pattern => !existingContent.includes(pattern)
      );

      // If all patterns exist, no need to update
      if (
        missingEnvPatterns.length === 0 &&
        missingSecretPatterns.length === 0
      ) {
        return {
          success: true,
          message: '.gitignore already contains all EnvX patterns',
          filePath: gitignorePath,
        };
      }

      let newContent = existingContent.trim();
      const addedSections = [];

      // Add Environment files section if needed
      if (missingEnvPatterns.length > 0) {
        const envSection = [
          '',
          '# Environment files',
          ...missingEnvPatterns.map(pattern =>
            pattern === '!.env.*.gpg' ? `${pattern}` : pattern
          ),
        ];
        newContent += (newContent ? '\n' : '') + envSection.join('\n');
        addedSections.push('Environment files');
      }

      // Add EnvX secrets section if needed
      if (missingSecretPatterns.length > 0) {
        const secretSection = [
          '',
          '# EnvX secrets',
          ...missingSecretPatterns.map(pattern =>
            pattern === '.envrc' ? `${pattern}` : pattern
          ),
        ];
        newContent += (newContent ? '\n' : '') + secretSection.join('\n');
        addedSections.push('EnvX secrets');
      }

      newContent += '\n';

      await fs.writeFile(gitignorePath, newContent, 'utf-8');

      const message =
        addedSections.length > 0
          ? `Successfully updated .gitignore with ${addedSections.join(' and ')} patterns`
          : 'Successfully updated .gitignore with EnvX patterns';

      return {
        success: true,
        message,
        filePath: gitignorePath,
      };
    } catch (error) {
      return {
        success: false,
        message: `Failed to update .gitignore: ${error}`,
        filePath: gitignorePath,
        error: error as Error,
      };
    }
  }
}
