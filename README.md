# EnvX 🔐

Environment file encryption and management tool for secure development workflows.

[![npm version](https://badge.fury.io/js/envx-cli.svg)](https://badge.fury.io/js/envx-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [Commands](#commands)
  - [envx init](#envx-init)
  - [envx create](#envx-create)
  - [envx encrypt](#envx-encrypt)
  - [envx decrypt](#envx-decrypt)
  - [envx interactive](#envx-interactive)
  - [envx list](#envx-list)
  - [envx copy](#envx-copy)
  - [envx status](#envx-status)
  - [envx config](#envx-config)
  - [envx run](#envx-run)
  - [envx secret](#envx-secret)
  - [envx key](#envx-key)
  - [envx files](#envx-files)
  - [envx skill](#envx-skill)
  - [Update notice & tips](#update-notice--tips)
- [Configuration](#configuration)
  - [.envrc File](#envrc-file)
  - [.envxrc File (Project Config)](#envxrc-file-project-config)
  - [Secret Variable Naming](#secret-variable-naming)
  - [Environment Filtering](#environment-filtering)
  - [File Structure](#file-structure)
- [Workflow Examples](#workflow-examples)
  - [Basic Workflow](#basic-workflow)
  - [Deployment Workflow](#deployment-workflow)
  - [Team Workflow](#team-workflow)
  - [Multi-Service Management](#multi-service-management)
  - [Batch Operations](#batch-operations)
  - [Copy to .env Workflow](#copy-to-env-workflow)
  - [Dry Run Workflow](#dry-run-workflow)
- [Security Best Practices](#security-best-practices)
- [Integration with Direnv](#integration-with-direnv)
- [Troubleshooting](#troubleshooting)
- [API Reference](#api-reference)
  - [Environment Variables](#environment-variables)
  - [Exit Codes](#exit-codes)
- [Testing](#testing)
  - [Running Tests](#running-tests)
  - [Testing Philosophy](#testing-philosophy)
  - [Test Coverage](#test-coverage)
  - [Test Structure](#test-structure)
- [Development](#development)
  - [Building from Source](#building-from-source)
  - [Architecture](#architecture)
  - [Development Workflow](#development-workflow)
  - [Contributing](#contributing)
- [Changelog](#changelog)
- [License](#license)
- [Support](#support)

## Overview

EnvX is a command-line tool that helps you securely manage environment files across different stages (development, staging, production) using GPG encryption. It provides a simple workflow for encrypting sensitive environment variables while maintaining ease of use for development teams.

## Features

- **GPG-based encryption** for maximum security
- **Stage-based management** (development, staging, production, etc.)
- **Arbitrary secret files** — register any non-`.env` secret (`google-services.json`, certs, keystores) with `envx files` and encrypt it with the same workflow
- **Interactive setup** with guided configuration
- **Batch operations** on multiple files and directories
- **Secret management** with `.envrc` integration
- **Project configuration** via `.envxrc` for per-project ignore patterns and environment tracking
- **Environment filtering** to auto-ignore non-secret files (example, sample, template)
- **Dry run mode** to preview operations without making changes
- **Config management** CLI for managing project settings without editing JSON
- **Beautiful CLI** with colored output and progress indicators
- **Best practices** enforcement and security recommendations
- 🤖 **AI agent skill**: `envx skill add` installs a SKILL.md that teaches AI coding agents (Claude Code, Cursor, Codex) the envx workflow

## Prerequisites

Before using EnvX, ensure you have:

- **Node.js** >= 14.0.0
- **GPG** (GNU Privacy Guard) installed and configured

### Installing GPG

#### macOS

```bash
brew install gnupg
```

#### Ubuntu/Debian

```bash
sudo apt-get install gnupg
```

#### Windows

Download from [https://gnupg.org/download/](https://gnupg.org/download/)

#### Verify Installation

```bash
gpg --version
```

## Installation

### Global Installation (Recommended)

```bash
npm install -g envx-cli
```

### Local Installation

```bash
npm install envx-cli
npx envx --help
```

## Quick Start

1. **Initialize EnvX in your project:**

```bash
envx init
```

2. **Create environment files:**

```bash
envx create -e development
envx create -e production
```

3. **Set up secrets for encryption:**

```bash
envx interactive
```

4. **Encrypt your environment files:**

```bash
envx encrypt -e production
```

5. **Commit encrypted files to git:**

```bash
git add *.gpg
git commit -m "Add encrypted environment files"
```

6. **Copy environment to .env for use:**

```bash
envx copy -e production
```

7. **Decrypt when needed:**

```bash
envx decrypt -e production
```

## Commands

### `envx init`

Initialize EnvX in a new project with guided setup.

```bash
envx init
```

The init wizard will:

1. Verify GPG is available
2. Discover existing environment files, auto-ignoring non-secret files (example, sample, template)
3. Let you select which environments to manage via checkbox prompt
4. Offer to add non-selected environments to the ignore list in `.envxrc`
5. Save your selected environments to `.envxrc`
6. Update `.gitignore` with recommended patterns
7. Offer to install the envx agent skill for AI coding agents (Claude Code, Cursor, Codex)
8. Optionally start interactive secret setup
9. Optionally encrypt your environment files immediately after setup

**Options:**

- `-c, --cwd <path>` - Working directory

### `envx create`

Create new environment files.

```bash
# Create a single environment file
envx create -e development

# Interactive mode for multiple environments
envx create -i

# Use a template file
envx create -e production -t .env.example

# Overwrite existing files
envx create -e staging --overwrite
```

**Options:**

- `-e, --environment <env>` - Environment name
- `-t, --template <path>` - Template file path
- `-i, --interactive` - Interactive mode
- `--overwrite` - Overwrite existing files
- `-c, --cwd <path>` - Working directory

### `envx encrypt`

Encrypt environment files using GPG.

```bash
# Encrypt specific environment
envx encrypt -e production

# Encrypt all environments at once
envx encrypt --all

# Preview what would be encrypted (no changes made)
envx encrypt -e production --dry-run

# Use custom secret from .envrc
envx encrypt -e production -s CUSTOM_SECRET

# Interactive file selection (for single environment)
envx encrypt -e staging -i

# Encrypt all with specific passphrase
envx encrypt --all -p "your-passphrase"

# Overwrite existing encrypted files
envx encrypt -e production --overwrite
```

**Options:**

- `-e, --environment <env>` - Environment name (required unless using --all)
- `-a, --all` - Process all available environments
- `-p, --passphrase <pass>` - Encryption passphrase
- `-s, --secret <secret>` - Secret variable name from .envrc
- `-i, --interactive` - Interactive file selection (disabled with --all)
- `--overwrite` - Overwrite existing encrypted files
- `--dry-run` - Show what would happen without making changes
- `-c, --cwd <path>` - Working directory

### `envx decrypt`

Decrypt environment files.

```bash
# Decrypt specific environment
envx decrypt -e production

# Decrypt all environments at once
envx decrypt --all

# Preview what would be decrypted (no changes made)
envx decrypt -e production --dry-run

# Overwrite existing files without confirmation
envx decrypt -e development --overwrite

# Decrypt all with overwrite flag
envx decrypt --all --overwrite

# Interactive file selection (for single environment)
envx decrypt -e staging -i
```

**Options:**

- `-e, --environment <env>` - Environment name (required unless using --all)
- `-a, --all` - Process all available environments
- `-p, --passphrase <pass>` - Decryption passphrase
- `-s, --secret <secret>` - Secret variable name from .envrc
- `-i, --interactive` - Interactive file selection (disabled with --all)
- `--overwrite` - Overwrite existing files without confirmation
- `--dry-run` - Show what would happen without making changes
- `-c, --cwd <path>` - Working directory

### `envx interactive`

Interactive setup for `.envrc` file with secrets.

```bash
# Start interactive setup
envx interactive

# Overwrite existing .envrc
envx interactive --overwrite

# Generate random secrets for all environments
envx interactive --generate
```

**Options:**

- `--overwrite` - Overwrite existing .envrc file
- `--generate` - Generate random secrets
- `-c, --cwd <path>` - Working directory

### `envx list`

List all environment files and their status. Automatically filters out non-secret environments (example, sample, template) based on your [ignore patterns](#environment-filtering).

```bash
# List all environment files
envx list

# Short alias
envx ls
```

**Options:**

- `-c, --cwd <path>` - Working directory

### `envx copy`

Copy environment file from a specific stage to `.env`. This command is perfect for deployment scenarios where you need to activate a specific environment configuration.

```bash
# Copy production environment to .env (single directory)
envx copy -e production

# Copy to ALL directories with environment files (multi-service)
envx copy -e production --all

# Copy development environment to .env
envx copy -e development

# Copy with overwrite (no confirmation)
envx copy -e staging --overwrite

# Copy from encrypted file (auto-decrypts)
envx copy -e production -p "your-passphrase"

# Use secret from .envrc for encrypted files
envx copy -e production -s PRODUCTION_SECRET

# Copy production to all services from project root
envx copy -e production --all --overwrite
```

**Options:**

- `-e, --environment <env>` - Environment name (required)
- `-a, --all` - Process all directories with environment files
- `-p, --passphrase <pass>` - Passphrase for decryption (if source is encrypted)
- `-s, --secret <secret>` - Secret variable name from .envrc
- `--overwrite` - Overwrite existing .env file without confirmation
- `-c, --cwd <path>` - Working directory

**How it works:**

- **Single directory mode**: Copies `.env.<environment>` to `.env` in current directory
- **Multi-directory mode (`--all`)**: Finds all directories with environment files and copies to each
- If `.env.<environment>` exists (unencrypted), it copies directly to `.env`
- If `.env.<environment>.gpg` exists (encrypted), it decrypts and copies to `.env`
- Prefers unencrypted files over encrypted ones if both exist
- Creates backup of existing `.env` file during encrypted operations
- Shows security warnings when copying production environments

### `envx status`

Show project encryption status and recommendations. Automatically filters out non-secret environments based on your [ignore patterns](#environment-filtering).

```bash
envx status
```

**Options:**

- `-c, --cwd <path>` - Working directory

### `envx config`

Manage project configuration stored in `.envxrc` without editing JSON manually.

#### `envx config show`

Display the current `.envxrc` configuration, showing both custom settings and defaults.

```bash
envx config show
```

#### `envx config ignore list`

List all current ignore patterns (from `.envxrc` or defaults).

```bash
envx config ignore list
```

#### `envx config ignore add <pattern>`

Add a pattern to the ignore list. Environments matching this pattern will be excluded from operations like `--all`, `list`, and `status`.

```bash
# Ignore the "test" environment
envx config ignore add test

# Ignore a custom environment name
envx config ignore add local-dev
```

#### `envx config ignore remove <pattern>`

Remove a pattern from the ignore list.

```bash
envx config ignore remove test
```

#### `envx config exclude list`

List all excluded directories (from `.envxrc` or defaults). These directories are skipped during environment file discovery, which is useful in monorepos and projects with build artifacts.

```bash
envx config exclude list
```

#### `envx config exclude add <dir>`

Add a directory to the exclusion list.

```bash
# Exclude Vercel build output
envx config exclude add .vercel

# Exclude a custom build directory
envx config exclude add out
```

#### `envx config exclude remove <dir>`

Remove a directory from the exclusion list.

```bash
envx config exclude remove build
```

#### `envx config reset`

Reset ignore patterns and directory exclusions to defaults. Registered files (`files`) and managed environments are preserved — they are project state, not preferences.

```bash
envx config reset
```

### `envx run`

Decrypts an env file **in memory** and runs a command with those variables injected into its environment. Inspired by `dotenvx run`.

**The defining property: plaintext secrets never touch the disk.** Decryption happens in-process; the decrypted content is parsed in memory and passed to the spawned sub-process via its environment. When the sub-process exits, the plaintext is gone.

#### Usage

```bash
envx run [options] -- <command> [args...]
```

The `--` separator is recommended — everything after it is passed literally to the sub-process.

#### Options

| Flag                            | Description                                                                                                                |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `-e, --environment <stage>`     | Stage to load. Uses the nearest `.env.<stage>.gpg` (preferred) or `.env.<stage>`, walking up from cwd to the project root. |
| `-f, --env-file <path>`         | Explicit env file (repeatable). Encryption auto-detected by `.gpg` extension.                                              |
| `--env <KEY=VAL>`               | Inline override (repeatable). Wins over file values (subject to `--overload`).                                             |
| `-p, --passphrase <passphrase>` | GPG passphrase. Only used when any source is encrypted. Falls back to `.envrc` then interactive prompt.                    |
| `-c, --cwd <path>`              | Working directory for file resolution and the sub-process (default: `process.cwd()`).                                      |
| `--overload`                    | Let files and inline overrides beat existing `process.env` values.                                                         |
| `--dry-run`                     | Print resolved source list and injected key names, then exit. Never prints values.                                         |

#### Examples

```bash
# Run a node server with production secrets
envx run -e production -- node server.js

# Dev mode from a plain file
envx run -f .env.local -- npm run dev

# Multiple files — later wins
envx run -f .env -f .env.local -- vitest

# Stage plus an inline override
envx run -e staging --env LOG_LEVEL=debug -- npm test

# Stage plus an extra file to override select keys
envx run -e production -f .env.overrides --overload -- npm start

# Inspect what would be injected without running anything
envx run -e production --dry-run -- npm start
```

#### Precedence rules

`envx run` uses dotenvx-style precedence by default:

1. **`process.env` wins over file values** unless you pass `--overload`. This makes it safe to invoke from a shell that already has some variables set (`NODE_ENV`, `PATH`, etc.) — they won't be silently overwritten by file contents.
2. **Within the source list**, later sources override earlier ones. The order is: stage (`-e`) → files (`-f`, in argv order) → inline (`--env`, in argv order). Inline overrides always sit last and therefore beat file values.
3. **When both `.env.<stage>` and `.env.<stage>.gpg` exist**, the encrypted file wins. The encrypted file is the source of truth; the plain file is a working copy.
4. **`${VAR}` expansion** inside env values is supported via `dotenv-expand`. References resolve against the current file's own keys plus `process.env` at parse time. Command substitution (`$(...)`) is NOT supported.

#### Security notes

- The spawn helper uses `shell: false`, so argv values are passed literally to the underlying executable. Shell features (`$VAR`, `&&`, `|`, globs) are **not** interpreted in argv. Users who need shell features must wrap their command explicitly: `envx run -e prod -- sh -c 'cmd1 && cmd2'`.
- The `--dry-run` output contains key names only — never values. It's safe to paste into issues or logs.
- On decryption failure (wrong passphrase, corrupt file), `envx run` exits with a non-zero code and **does not** fall back to a plain `.env.<stage>` file if one exists. Encrypted-wins means encrypted is the source of truth; silent fallback would hide bugs.
- The sub-process's exit code propagates back. If `npm test` exits 1, `envx run -e test -- npm test` also exits 1.

### `envx key`

Initialize or rotate the GPG passphrases stored in the project's `.envrc`.

```bash
envx key init --files                   # Add a missing FILES_SECRET
envx key rotate --all --dry-run         # Preview passphrase names and file paths
envx key rotate -e production           # Rotate the stage and its registered files
envx key rotate --files                 # Rotate the global registered files
envx key rotate --all                   # Rotate this project's managed groups
envx key recover                        # Recover an interrupted operation
```

`key init --files` preserves existing `.envrc` exports and refuses to replace
`FILES_SECRET` or initialize over existing global ciphertext. In a Git checkout
it makes sure `.envrc` is ignored before completing. Interactive setup also
offers generated or custom passphrases for global files.

`key rotate` requires an explicit scope. Use `--yes` to confirm in a
non-interactive shell. The command resolves the current project from the root
or a subdirectory and accepts `--cwd`. Stage-bound files follow their stage's
passphrase. Global files use `FILES_SECRET`. Child projects with their own envx
configuration or Git root can be rotated from those projects. Registered file
paths belong to the project that owns their registry.

Rotation reads the existing ciphertext, streams it through GPG, and verifies
the new ciphertext before replacing it. Plaintext copies are left alone. The
old passphrase must be available as a simple literal export in `.envrc` and
must open each selected file. The dry run inspects scope and configuration
without testing whether the current passphrase opens the ciphertext.

If the process stops during replacement, run `envx key recover` before using
the affected files. Recovery restores the original versions for an interrupted
replacement or finishes cleaning up a completed rotation (pass `--force` if a
stale PID was reused after a crash or reboot). Recovery data is private and goes
in Git metadata when available. Close other envx writers before rotating.
Rotation requires POSIX GPG pipes (macOS, Linux, or WSL).

Share the new passphrases with teammates and update CI through your usual
secret manager. Older Git revisions can still be opened with the old
passphrase. Rotate the underlying credentials if an old passphrase was exposed.

### `envx secret`

Set, remove, and list variables **inside** `.env.<stage>.gpg` without ever writing plaintext to disk. Combined with `envx run`, a project never needs a raw `.env` file: values go straight into the encrypted file, and `envx run` decrypts them in memory.

#### Usage

```bash
# Set a variable (prompts for the value, masked)
envx secret set DATABASE_URL -e production

# Pipe a value in (CI, multiline values such as PEM keys)
cat key.pem | envx secret set SIGNING_KEY -e production --stdin

# Overwrite an existing variable without asking
envx secret set API_KEY -e staging --force

# Remove a variable (asks you to type its name to confirm)
envx secret remove API_KEY -e staging
envx secret rm API_KEY -e staging --yes   # skip the typed confirmation

# List variable names — never values
envx secret list                 # table: variables × stages
envx secret ls -e production     # one stage

# Reconcile a plaintext .env.<stage> that has drifted from the .gpg
envx secret sync -e production                  # shows the diff, asks which side wins
envx secret sync -e production --from encrypted # .gpg wins, plaintext is overwritten
```

#### Flags

| Flag                             | Subcommands     | Description                                                             |
| -------------------------------- | --------------- | ----------------------------------------------------------------------- |
| `-e, --environment <env>`        | all             | Stage to edit. Prompted for when omitted in a terminal; required in CI. |
| `--stdin`                        | `set`           | Read the value from stdin instead of prompting.                         |
| `-f, --force`                    | `set`           | Overwrite an existing variable without asking.                          |
| `-y, --yes`                      | `remove`        | Skip the typed confirmation.                                            |
| `--sync-from <plain\|encrypted>` | `set`, `remove` | When the plaintext copy has diverged, let this side win first.          |
| `--from <plain\|encrypted>`      | `sync`          | Side that wins.                                                         |
| `-p, --passphrase <passphrase>`  | all             | Passphrase; otherwise `<STAGE>_SECRET` from `.envrc`, then a prompt.    |
| `-c, --cwd <path>`               | all             | Working directory.                                                      |

#### Behavior

- **Which file**: envx walks up from the current directory to the project root and edits the first `.env.<stage>.gpg` (or `.env.<stage>`) it finds, so a package-local file in a monorepo wins over the root one. If none exists, `set` creates `.env.<stage>.gpg` at the project root. `envx run -e` resolves files the same way, so it works from any subdirectory.
- **No plaintext on disk**: the file is decrypted in memory, one line is changed (comments and order are preserved), and the result is re-encrypted through a pipe to gpg. The new ciphertext is written to a temp file and renamed into place, so a failure never leaves a half-written file.
- **Values are stored verbatim**: values are quoted and `$` is escaped so `envx run` reads back exactly what you typed — including quotes, `#`, `$`, and newlines. Values are never accepted as command-line arguments, so they can't end up in shell history.
- **New stages**: if there is no `<STAGE>_SECRET` in `.envrc` yet, `set` offers to generate a passphrase and append it to `.envrc`.
- **Plaintext copy present**: if `.env.<stage>` sits next to the `.gpg` and is identical, both are updated together. If they differ, envx refuses to edit, prints which variables differ (`+` only in plaintext, `-` only in encrypted, `~` value differs), and offers to sync in either direction. In non-interactive shells pass `--sync-from plain|encrypted` or run `envx secret sync`. `secret list` flags a diverged copy without changing anything.
- **Plaintext only**: if only `.env.<stage>` exists, `set`/`remove` offer to encrypt it first.

#### Using `envx secret` with AI coding agents

`envx secret` keeps values off disk and out of shell history, but anything an AI agent sees or types ends up in the conversation transcript, which is stored and sent to the model provider. A secret is only safe if it never passes through the agent.

| Situation                                                                                                         | Safe? | Why                                                                           |
| ----------------------------------------------------------------------------------------------------------------- | ----- | ----------------------------------------------------------------------------- |
| You run `envx secret set API_KEY -e production` in your own terminal                                              | Yes   | The value goes from your keyboard to gpg; the agent never sees it.            |
| The agent pipes a generated value: `openssl rand -hex 32 \| envx secret set SESSION_SECRET -e production --stdin` | Yes   | The value is created inside the pipe and never printed.                       |
| The agent lists names, removes variables, or runs `envx run -e production -- npm start`                           | Yes   | No values are shown.                                                          |
| You paste a real API key into chat and the agent stores it with `--stdin`                                         | No    | The file is encrypted, but the key is already in the chat history. Rotate it. |
| The agent runs `envx run -e production -- printenv`                                                               | No    | It prints every secret.                                                       |

An agent's shell is not interactive, so `envx secret set` without `--stdin` exits with code 2 and tells the agent to hand the command to you. The agent can't type a value at the prompt itself. The bundled agent skill (`envx skill add`) teaches agents these rules: hand real credentials to the user, generate values inside the pipe, set only non-secret config directly, and check results with `envx secret list` or `envx run --dry-run`.

### `envx files`

Register arbitrary secret files — service account JSON, certificates, keystores, anything that isn't a `.env.<stage>` file — and encrypt/decrypt them the same way as environment files. Registrations live in `.envxrc`'s `files` array, so the registry is committable project config, not a secret store itself.

Each registered file is either **stage-bound** (tied to one environment) or **global** (not tied to any stage).

#### Usage

```bash
# Register files
envx files add certs/signing.p12                             # global — uses FILES_SECRET
envx files add android/google-services.json -e production    # stage-bound — uses PRODUCTION_SECRET
envx files add secrets.json --no-gitignore                    # register without touching .gitignore

# Manage the registry
envx files list                       # registered files + on-disk status
envx files remove certs/signing.p12   # unregister (leaves .gitignore alone)

# Encrypt / decrypt
envx files encrypt                    # encrypt every registered file
envx files encrypt certs/signing.p12  # encrypt just one
envx files decrypt --overwrite        # decrypt all, no confirmation prompts
envx files encrypt --dry-run          # preview, no changes
```

#### Flags

| Flag                            | Subcommands          | Description                                                    |
| ------------------------------- | -------------------- | -------------------------------------------------------------- |
| `-e, --environment <env>`       | `add`                | Bind the file to a stage; omit to register a global file.      |
| `--no-gitignore`                | `add`                | Skip adding the path (and its `.gpg` sibling) to `.gitignore`. |
| `-p, --passphrase <passphrase>` | `encrypt`, `decrypt` | Passphrase to use directly.                                    |
| `-s, --secret <secret>`         | `encrypt`, `decrypt` | Secret variable name from `.envrc`.                            |
| `--overwrite`                   | `decrypt`            | Overwrite existing plaintext files without confirmation.       |
| `--dry-run`                     | `encrypt`, `decrypt` | Show what would happen without making changes.                 |
| `-c, --cwd <path>`              | all                  | Working directory.                                             |

#### Behavior

- **Registry**: entries are `{ path, stage? }` in `.envxrc`'s `files` array, with `path` root-relative (relative to the nearest `.envrc`/`.envxrc`/`.git` ancestor). Paths that resolve outside the project root are rejected (via `rebaseToRoot`); an absolute path pointing inside the root is accepted and normalized to a root-relative path. `.gpg` paths and hand-edited `.envxrc` entries with absolute/`..` paths are rejected by the schema.
- **Stage-bound vs global**: an entry with `stage` set is encrypted/decrypted with that stage's `<STAGE>_SECRET` — the same variable `envx encrypt`/`envx decrypt` already use. An entry without a `stage` uses a dedicated `FILES_SECRET` variable in `.envrc`.
- **Ride-along**: `envx encrypt -e <stage>` and `envx decrypt -e <stage>` automatically process any registered files bound to that stage, reusing the passphrase already resolved for the stage — no separate `envx files` call needed. `envx encrypt --all` / `envx decrypt --all` process **every** registered file, stage-bound and global alike.
- **Idempotency and safety**: `files encrypt` skips a file whose existing `.gpg` already decrypts to identical content; `files decrypt` backs up an existing plaintext file before overwriting it and restores the backup if decryption fails — the same behavior as `envx encrypt`/`envx decrypt`.
- **`.gitignore`**: `files add` appends the plaintext path plus a `!<path>.gpg` negation under an `# EnvX files` section, so the encrypted sibling stays committable. `--no-gitignore` skips this; `files remove` never touches `.gitignore`.
- **Git-tracked warning**: `files add` warns if the plaintext path is already tracked by git, since the secret may already be committed to history.

### `envx skill`

Install an Agent Skills–standard `SKILL.md` that teaches AI coding agents
(Claude Code, Cursor, Codex — any agent that reads the format) how to use
envx safely in this project: the decrypt → edit → encrypt loop, `envx run`,
the files registry, and rules against committing or printing plaintext.

```bash
# Install: writes .agents/skills/envx/SKILL.md plus copies into
# agent dirs detected at the project root (.claude, .cursor, .codex)
envx skill add

# Target specific agents explicitly
envx skill add --agent claude cursor

# Overwrite locally edited copies
envx skill add --force

# Remove all installed copies
envx skill remove
```

Locally edited copies are never overwritten without `--force`. Commit the
installed files so every agent (and teammate) gets them. `envx init` offers
this install during project setup.

The same skill is installable without envx via the skills.sh ecosystem:

```bash
npx skills add rahulretnan/envx-cli
```

### Update notice & tips

After interactive commands, envx may print a dim one-line "update available"
note (when a newer `envx-cli` is on npm) and a random usage tip. Both are
suppressed automatically in non-interactive output (pipes, CI, `--quiet`).
Disable them entirely with:

```bash
export ENVX_NO_HINTS=1
```

## Configuration

### `.envrc` File

EnvX uses `.envrc` files to store encryption secrets. The format follows the direnv convention:

```bash
# Environment secrets generated by envx
export DEVELOPMENT_SECRET="your-development-secret"
export STAGING_SECRET="your-staging-secret"
export PRODUCTION_SECRET="your-production-secret"
```

### `.envxrc` File (Project Config)

EnvX supports a `.envxrc` JSON file in your project root for per-project configuration. This file is automatically managed by `envx init` and `envx config` commands.

```json
{
  "ignore": ["example", "sample", "template", "local-dev"],
  "environments": ["development", "staging", "production"],
  "excludeDirs": ["node_modules", ".git", "dist", ".next", ".turbo", "build"]
}
```

**Fields:**

| Field          | Type                    | Description                                                                                                                                                                                                                                         |
| -------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ignore`       | `string[]`              | Patterns to exclude from environment discovery. Environments whose names match any pattern (case-insensitive) are filtered from `--all`, `list`, and `status` operations. Defaults to `["example", "sample", "template"]` if not set.               |
| `environments` | `string[]`              | List of managed environments. Set during `envx init` based on your selection.                                                                                                                                                                       |
| `excludeDirs`  | `string[]`              | Directories to exclude from file discovery. Prevents scanning into build artifacts and dependency directories. Defaults to `["node_modules", ".git", "dist", ".next", ".turbo", ".output", ".nuxt", ".cache", "build", "coverage", ".svelte-kit"]`. |
| `files`        | `Array<{path, stage?}>` | Registered secret files (root-relative paths). Stage-bound files join `encrypt/decrypt -e <stage>`; global files use `FILES_SECRET`. Managed via `envx files add/remove/list`.                                                                      |

You can manage this file through the CLI:

```bash
# View current config
envx config show

# Add a custom ignore pattern
envx config ignore add test

# Remove a pattern
envx config ignore remove sample

# Add a directory exclusion
envx config exclude add .vercel

# Remove a directory exclusion
envx config exclude remove build

# Reset to defaults
envx config reset
```

Or edit `.envxrc` directly as JSON.

### Secret Variable Naming

EnvX follows the convention: `<STAGE>_SECRET`

Examples:

- `DEVELOPMENT_SECRET`
- `STAGING_SECRET`
- `PRODUCTION_SECRET`
- `LOCAL_SECRET`

Stage-bound [registered files](#envx-files) reuse their stage's `<STAGE>_SECRET`. Global registered files (no stage) use a fixed `FILES_SECRET` variable instead.

### Environment Filtering

EnvX automatically filters non-secret environment files from discovery operations. By default, files matching `example`, `sample`, or `template` are excluded.

This filtering applies to:

- `envx encrypt --all` / `envx decrypt --all` (batch operations)
- `envx list` (environment listing)
- `envx status` (project status)
- `envx init` (environment discovery)

**How it works:**

1. If `.envxrc` exists with an `ignore` field, those patterns are used
2. If no `.envxrc` exists or `ignore` is not set, the defaults are used: `["example", "sample", "template"]`
3. Pattern matching is case-insensitive (`.env.Example` matches pattern `example`)

**Customizing filters:**

```bash
# Add a custom pattern
envx config ignore add test

# Remove a default pattern (to include it in operations)
envx config ignore remove template

# See current patterns
envx config ignore list
```

**Bypass filtering:** Pass an explicit empty ignore list programmatically via `findAllEnvironments(cwd, [])` to include all environments.

#### Directory Exclusion (Monorepo Support)

EnvX automatically excludes build artifact and dependency directories from file discovery. This prevents `.env.*` files duplicated inside `node_modules`, `.next`, `dist`, `.turbo`, and other directories from appearing as spurious results.

**Default excluded directories:** `node_modules`, `.git`, `dist`, `.next`, `.turbo`, `.output`, `.nuxt`, `.cache`, `build`, `coverage`, `.svelte-kit`

**Customizing exclusions:**

```bash
# View current exclusions
envx config exclude list

# Add a directory
envx config exclude add .vercel

# Remove a directory (e.g., to scan build output)
envx config exclude remove build
```

### File Structure

```
your-project/
├── .env.development          # Unencrypted (local only)
├── .env.staging.gpg         # Encrypted (committed)
├── .env.production.gpg      # Encrypted (committed)
├── .envrc                   # Secrets (local only)
├── .envxrc                  # Project config (committed, shared)
└── .gitignore               # Excludes .env.* but allows *.gpg
```

### Monorepo support

envx discovers `.envrc` (passphrases) and `.envxrc` (project config) by walking upward from the current working directory. Running `envx run -e dev -- pnpm migrate` from `packages/db/` in a turborepo will automatically use the `.envrc` at the repo root — no need to duplicate configuration in every package. The walk stops at the first ancestor containing any of `.envrc`, `.envxrc`, or `.git`, whichever comes first. Stage files (`.env.<stage>[.gpg]`) still resolve from the current directory only.

`.envxrc` is now committed by default — it holds project configuration (ignore patterns, excluded directories, enrolled environments) that should be shared across the team. Only `.envrc` is git-ignored.

## Workflow Examples

### Basic Workflow

1. **Create environment files:**

```bash
envx create -e development
envx create -e production
```

2. **Edit your environment files:**

```bash
# Edit .env.development
echo "DATABASE_URL=postgresql://localhost:5432/myapp_dev" >> .env.development
echo "API_KEY=dev-api-key" >> .env.development

# Edit .env.production
echo "DATABASE_URL=postgresql://prod-server:5432/myapp" >> .env.production
echo "API_KEY=prod-api-key-secret" >> .env.production
```

3. **Set up encryption secrets:**

```bash
envx interactive
```

4. **Encrypt production secrets:**

```bash
envx encrypt -e production
```

5. **Copy environment for application use:**

```bash
# For development
envx copy -e development

# For production deployment
envx copy -e production
```

6. **Add to version control:**

```bash
echo ".env.*" >> .gitignore
echo "!*.gpg" >> .gitignore
git add .env.production.gpg .envxrc
git commit -m "Add encrypted production environment"
```

### Deployment Workflow

1. **Single service deployment:**

```bash
# On production server after pulling latest code
envx copy -e production --overwrite
```

2. **Multi-service deployment (from project root):**

```bash
# Copy production environment to ALL services at once
envx copy -e production --all --overwrite
```

3. **For local development with production data:**

```bash
# Copy production environment locally (be careful!)
envx copy -e production

# Or copy to all services locally
envx copy -e production --all
```

4. **Switch between environments easily:**

```bash
# Use development environment across all services
envx copy -e development --all --overwrite

# Switch to staging across all services
envx copy -e staging --all --overwrite

# Switch to production (with warning)
envx copy -e production --all --overwrite
```

### Team Workflow

1. **Clone repository and set up environment:**

```bash
git clone <your-repo>
cd <your-repo>

# For development
envx copy -e development

# For production deployment
envx copy -e production
```

2. **Make changes and re-encrypt:**

```bash
# Edit .env.production directly or copy from .env after changes
cp .env .env.production  # if you made changes to .env
envx encrypt -e production
git add .env.production.gpg
git commit -m "Update production configuration"
```

### Multi-Service Management

**From project root, manage all services at once:**

```bash
# Copy production environment to all services
envx copy -e production --all

# Copy staging environment to all services
envx copy -e staging --all --overwrite

# Perfect for deployment scripts
#!/bin/bash
envx copy -e production --all --overwrite
docker-compose up -d
```

### Batch Operations

**Process all environments at once:**

```bash
# Encrypt all environment files
envx encrypt --all

# Decrypt all environment files
envx decrypt --all

# Decrypt all with overwrite protection disabled
envx decrypt --all --overwrite
```

**Benefits of using `--all`:**

- **Efficiency**: Process multiple environments in one command
- **Consistency**: Same passphrase/secret handling across all environments
- **Automation**: Perfect for CI/CD pipelines and scripts
- **Safety**: Each environment is processed independently - failures in one don't stop others
- **Reporting**: Comprehensive summary showing results for each environment
- **Filtering**: Automatically skips non-secret environments (example, sample, template)

**Key Features of `--all` Flag:**

- **Sequential Processing**: Environments are processed one by one to avoid resource conflicts
- **Independent Operations**: Failure in one environment doesn't stop processing of others
- **Smart Passphrase Resolution**: Uses provided passphrase, environment-specific secrets, or prompts as needed
- **Comprehensive Reporting**: Shows detailed results for each environment plus overall summary
- **Safety Checks**: Validates compatibility with other flags (incompatible with `--environment` and `--interactive`)
- **Flexible Configuration**: Works with all existing options like `--passphrase`, `--secret`, `--cwd`, and `--overwrite`

### Copy to `.env` Workflow

**Activate environments for your application:**

```bash
# Activate development environment for local work
envx copy -e development

# Activate staging for testing
envx copy -e staging --overwrite

# Activate production for deployment
envx copy -e production --overwrite
```

**Use cases for `envx copy`:**

- **Deployment**: Copy environment configuration to `.env` for application use
- **Environment Switching**: Quickly switch between different configurations
- **Local Development**: Use production/staging config locally for debugging
- **Docker/Containers**: Set up environment in containerized deployments
- **CI/CD**: Activate specific environments during pipeline stages
- **Multi-Service**: Manage environment files across multiple services from project root
- **Batch Operations**: Copy same environment to all services with one command

### Dry Run Workflow

Preview encrypt/decrypt operations before executing them:

```bash
# See what files would be encrypted
envx encrypt -e production --dry-run

# Preview batch encryption
envx encrypt --all -p "your-passphrase" --dry-run

# Preview decryption
envx decrypt -e production --dry-run
```

Dry run mode shows:

- Which files would be processed
- The passphrase source (provided, `.envrc`, or interactive)
- Total file count

No files are created, modified, or deleted during a dry run.

## Security Best Practices

### Do's

- Always encrypt production and staging environment files
- Commit encrypted `.gpg` files to version control
- Commit `.envxrc` so the team shares the same project configuration
- Add `.envrc` to your `.gitignore` (it holds GPG passphrases)
- Use strong, unique secrets for each environment
- Regularly rotate encryption secrets
- Use `envx status` to check your security posture
- Use `--dry-run` to preview operations before executing

### Don'ts

- Never commit unencrypted `.env.*` files (except templates)
- Don't commit `.envrc` files to version control (they hold GPG passphrases)
- Don't use weak or predictable passphrases
- Don't share secrets through insecure channels
- Don't leave decrypted files in production environments
- Don't paste real secrets into AI chats; run `envx secret set` in your own terminal instead (see [Using `envx secret` with AI coding agents](#using-envx-secret-with-ai-coding-agents))

### Recommended `.gitignore`

```gitignore
# Environment files
.env.*
!.env.example
!.env.template
!*.gpg

# EnvX secrets (project config in .envxrc is committable)
.envrc
```

## Integration with Direnv

EnvX works great with [direnv](https://direnv.net/) for automatic environment loading:

1. **Install direnv:**

```bash
# macOS
brew install direnv

# Ubuntu/Debian
sudo apt install direnv
```

2. **Add to your shell profile:**

```bash
# For bash
echo 'eval "$(direnv hook bash)"' >> ~/.bashrc

# For zsh
echo 'eval "$(direnv hook zsh)"' >> ~/.zshrc
```

3. **Allow direnv in your project:**

```bash
direnv allow
```

Now your secrets will be automatically loaded when you enter the project directory!

## Troubleshooting

### GPG Issues

**Problem:** `gpg: command not found`

```bash
# Install GPG (see Prerequisites section)
```

**Problem:** `gpg: decryption failed: Bad session key`

```bash
# Wrong passphrase - try again or check your .envrc file
envx decrypt -e production
```

**Problem:** `gpg: can't connect to the agent`

```bash
# Restart GPG agent
gpgconf --kill gpg-agent
gpgconf --launch gpg-agent
```

### Permission Issues

**Problem:** `EACCES: permission denied`

```bash
# Check file permissions
ls -la .env.*
chmod 644 .env.*
```

### File Not Found

**Problem:** `Template file not found`

```bash
# Check if template exists
ls -la .env.example
# Or create without template
envx create -e development
```

## API Reference

### Environment Variables

EnvX respects the following environment variables:

- `ENVX_DEFAULT_CWD` - Default working directory
- `ENVX_GPG_BINARY` - Custom GPG binary path
- `NODE_ENV` - Affects error reporting verbosity

### Exit Codes

| Code | Constant         | Description                      |
| ---- | ---------------- | -------------------------------- |
| `0`  | `SUCCESS`        | Operation completed successfully |
| `1`  | `GENERAL_ERROR`  | General error                    |
| `2`  | `INVALID_ARGS`   | Invalid arguments provided       |
| `3`  | `FILE_ERROR`     | File operation failed            |
| `4`  | `GPG_ERROR`      | GPG operation failed             |
| `5`  | `USER_CANCELLED` | Operation cancelled by user      |

## Testing

EnvX includes a comprehensive test suite covering core functionality, configuration management, and real-world CLI usage scenarios.

### Running Tests

```bash
# Run all tests
npm test

# Run core functionality tests
npm run test:core

# Run integration tests
npm run test:integration

# Run tests with coverage
npm run test:coverage

# Run tests in watch mode (for development)
npm run test:watch
```

### Testing Philosophy

The test suite prioritizes **essential functionality** over comprehensive coverage:

- **Core business logic** - Command validation, file utilities, path manipulation
- **Configuration management** - `.envxrc` read/write/merge, ignore patterns, defaults
- **Real CLI scenarios** - Actual command execution in various environments
- **Critical workflows** - User-facing functionality that must work reliably

### Test Coverage

**Current Status**: 380+ tests across 17 suites (run `npm test` for the live count)

- **Core Tests** cover essential functionality
  - Schema validation (command inputs, registered-file path rules)
  - File utilities (path manipulation, secret generation, gitignore, registry helpers)
  - Command logic (workflow patterns and decision logic)
  - All-flag functionality (batch operations, error handling)
  - EnvxrcConfig infrastructure (read/write/merge, ignore patterns, filtering)
  - Config command (show, add, remove, reset operations)
  - Copy command (single/multi-directory, encrypted/unencrypted)
  - Registered files (registry management, encrypt/decrypt engine, ride-along, review-fix regressions)

- **Integration Tests** cover real CLI usage
  - Help/version commands
  - Create command functionality
  - Init command validation
  - Config subcommand (show, ignore, reset)
  - Dry run flag (encrypt/decrypt)
  - Copy `--all` flag
  - Environment filtering (list, status)
  - Registered files (add/list/remove, binary round-trip, `--all` ride-along)
  - Error handling scenarios
  - Environment validation

### Test Structure

```
__tests__/
├── core/                    # Essential functionality tests
│   ├── schemas.test.ts     # Input validation for all commands
│   ├── file.test.ts        # File utilities, path manipulation, gitignore
│   ├── commands.test.ts    # Command workflow logic patterns
│   ├── all-flag.test.ts    # Batch operations and --all flag functionality
│   ├── envxrc.test.ts      # .envxrc config read/write/merge/filtering
│   └── config.test.ts      # Config command operations
└── integration/            # End-to-end CLI tests
    └── cli.test.ts         # Real CLI execution scenarios
```

For detailed testing information, see [TESTING.md](TESTING.md).

## Development

### Building from Source

```bash
git clone https://github.com/rahulretnan/envx-cli
cd envx-cli
npm install
npm run build
npm link
```

### Architecture

```
src/
├── index.ts                 # Entry point, CLI framework, inline commands
├── commands/                # Command implementations
│   ├── config.ts           # envx config subcommand
│   ├── copy.ts             # envx copy
│   ├── create.ts           # envx create
│   ├── decrypt.ts          # envx decrypt
│   ├── encrypt.ts          # envx encrypt
│   └── interactive.ts      # envx interactive
├── schemas/
│   └── index.ts            # Zod validation schemas
├── types/
│   └── index.ts            # TypeScript interfaces and enums
└── utils/
    ├── exec.ts             # GPG operations, CLI output (ExecUtils, CliUtils)
    ├── file.ts             # File discovery, .envrc/.envxrc, gitignore (FileUtils)
    └── interactive.ts      # User prompts via inquirer (InteractiveUtils)
```

**Key patterns:**

- Each command file exports `createXxxCommand()` (Commander command) and `executeXxx()` (core logic)
- All utility classes use static methods, no instances
- Zod schemas validate all command inputs; `--all` dynamically alters schema requirements
- Configuration resolution: `--passphrase` flag > `.envrc` file > interactive prompt
- Working directory: `--cwd` flag > `process.cwd()`

### Development Workflow

```bash
# Start development mode
npm run dev

# Run tests in watch mode
npm run test:watch

# Build and test
npm run build && npm test

# Lint and format
npm run lint:fix && npm run format
```

### Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feature-name`
3. Make your changes and add tests
4. Run tests: `npm test`
5. Ensure test coverage remains high: `npm run test:coverage`
6. Submit a pull request

#### Test Requirements

- New CLI commands must include integration tests
- Core utility functions must include unit tests
- Focus on user-facing functionality over implementation details
- Keep tests simple and maintainable
- Ensure tests verify real CLI behavior

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for detailed release notes.

## License

MIT © [rahulretnan](https://github.com/rahulretnan)

## Support

- [Issues](https://github.com/rahulretnan/envx-cli/issues)
- [Discussions](https://github.com/rahulretnan/envx-cli/discussions)
- Email: hi@rahulretnan.me

---

**Made with ❤️ by developers, for developers.**

_Remember: Security is not a feature, it's a requirement. EnvX helps you maintain security without sacrificing developer experience._
