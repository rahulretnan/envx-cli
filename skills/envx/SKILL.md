---
name: envx
description: >-
  Use when working in a project that manages secrets with envx (envx-cli):
  .env.<stage> files, .env.<stage>.gpg encrypted files, an .envrc passphrase
  file, an .envxrc JSON config, or registered secret files (certs, keystores,
  service-account JSON). Covers encrypting/decrypting env files, running
  commands with injected secrets, adding or changing individual variables
  safely, managing secret files, and safety rules for handling plaintext
  secrets.
---

# envx — encrypted environment and secret files

envx encrypts `.env.<stage>` files and registered secret files with GPG.
Encrypted `*.gpg` artifacts are committed to git; plaintext never is.

## Key files

| File                    | Purpose                                                                 | Committed?                           |
| ----------------------- | ----------------------------------------------------------------------- | ------------------------------------ |
| `.envrc`                | Passphrases: `export <STAGE>_SECRET="..."`, `export FILES_SECRET="..."` | **Never.** Never print its contents. |
| `.envxrc`               | JSON project config: `environments`, `ignore`, `excludeDirs`, `files`   | Yes                                  |
| `.env.<stage>`          | Plaintext env file (e.g. `.env.production`)                             | Never                                |
| `.env.<stage>.gpg`      | Encrypted env file                                                      | Yes                                  |
| Registered secret files | Paths listed in `.envxrc` `files` (plaintext)                           | Never (their `.gpg` siblings: yes)   |

## Discover state first

Do not assume which environments or secret files exist. Ask envx:

```bash
envx status        # encryption status + recommendations
envx list          # every env file, encrypted or not
envx config show   # .envxrc: environments, ignore patterns, files registry
envx files list    # registered secret files
```

Commands work from any subdirectory — envx finds `.envrc`/`.envxrc` by
walking upward to the project root (monorepo-safe).

## Core workflows

**Fresh clone / missing plaintext files:**

```bash
envx decrypt --all          # decrypt every environment + registered files
```

**After editing a plaintext env or registered secret file, re-encrypt and
commit only the `.gpg`:**

```bash
envx encrypt -e <stage>     # one environment (+ its stage-bound files)
envx encrypt --all          # everything
```

**Run a command with secrets injected in memory (nothing written to disk):**

```bash
envx run -e production -- npm start
envx run -e staging --env DEBUG=true -- npm test
```

Prefer `envx run` over decrypting to disk when a process just needs the
variables.

**Add, change, or remove one variable:** use `envx secret` (see the next
section). Do not create or edit a plaintext `.env.<stage>` to do it.

**Manage arbitrary secret files (service-account JSON, certs, keystores):**

```bash
envx files add path/to/secret.json                 # global (FILES_SECRET)
envx files add google-services.json -e production  # stage-bound
envx files encrypt
envx files decrypt
```

For a new file group, `envx key init --files` generates a missing
`FILES_SECRET` without replacing an existing one. For rotation, use
`envx key rotate --all --dry-run` or preview a narrower scope with
`-e <stage>` or `--files`. Run the rotation only for the scope the user
authorized. The command generates passphrases locally and shows only names and
paths. After an interruption, run `envx key recover` before using the affected
files. Share passphrases through the user's existing secret-management process.

**New environment:**

```bash
envx create -e staging     # then edit it, then: envx encrypt -e staging
```

## Adding and changing variables (agents)

`envx secret` edits `.env.<stage>.gpg` in memory: no plaintext file, value
never in argv. But anything you, the agent, see or type is stored in the
conversation transcript. A secret is only safe if it never passes through
you. Your shell is non-interactive, so envx will never prompt you; every
command that needs input fails with exit code 2 and names the flag to use.

Always pass `-e <stage>`. Check what exists first:

```bash
envx secret list                 # names × stages, never values
envx secret list -e production   # one stage
```

Pick the path by where the value comes from:

1. **Real credentials from a third party or the user** (API keys, DB
   passwords, OAuth secrets, tokens). Do NOT ask the user to paste them into
   chat. Give the user the exact command to run in their own terminal, where
   the prompt masks the value:

   ```bash
   envx secret set STRIPE_SECRET_KEY -e production
   ```

   Then confirm it landed with `envx secret list -e production`.

2. **Values the app can generate** (session secrets, JWT signing keys,
   internal tokens). Generate inside the pipe so the value never reaches
   your output:

   ```bash
   openssl rand -hex 32 | envx secret set SESSION_SECRET -e production --stdin
   ```

   Never add `tee`, `echo`, or anything else that prints the value.

3. **Non-secret configuration** (ports, log levels, feature flags, public
   URLs). You may set these directly:

   ```bash
   printf '%s' 'info' | envx secret set LOG_LEVEL -e staging --stdin
   ```

**If the user pastes a real secret into chat anyway:** tell them it is now
in the conversation history and should be rotated. Recommend they set the
new value themselves with path 1. Only store the pasted value with
`--stdin` if they explicitly ask you to after that warning.

**Changing an existing variable** fails with exit 2 unless you pass
`--force`. Only use `--force` when the user asked to replace that variable.

**Removing:** `envx secret remove <NAME> -e <stage> --yes`. Only pass
`--yes` when the user explicitly asked to remove that variable from that
stage. Confirm both the name and the stage first.

**Diverged copies:** if envx says `.env.<stage>` and `.env.<stage>.gpg` have
diverged, it prints which names differ (`+` only in plaintext, `-` only in
encrypted, `~` value differs). Show the user that list and ask which side
should win. Never choose yourself. Then run
`envx secret sync -e <stage> --from plain` or `--from encrypted`, and retry.

**No passphrase for a new stage** (`No passphrase for '<stage>'`): do not
generate one or write `.envrc` yourself. Ask the user to run
`envx secret set <NAME> -e <stage>` in their terminal, which offers to
generate one and save it, or to run `envx interactive`.

**Checking your work without seeing values:**

```bash
envx secret list -e production                  # names only
envx run -e production --dry-run -- npm start   # names that would be injected
```

Never run `envx run -- env`, `printenv`, `echo $VAR`, or any command that
prints a variable. Never `cat` or `envx decrypt` a stage just to inspect it.

**Exit codes:** `2` needs a flag or the user (read the message), `3` no
env file for that stage, `4` gpg or passphrase problem (ask the user, do
not guess), `5` cancelled.

## Safety rules

- NEVER commit or print plaintext secrets (`.env.<stage>`, registered
  files, `.envrc`). When asked about config, show variable NAMES only.
- NEVER ask the user to paste a real secret into chat, and never put a
  secret value in a command you write. Hand them the command instead.
- NEVER edit `.gpg` files directly — use `envx secret set/remove`, or edit
  the plaintext and re-encrypt.
- NEVER delete or rewrite `.envrc`; it may hold the only copy of the
  passphrases.
- NEVER invent, hardcode, or relocate passphrases. They come from `.envrc`
  (`<STAGE>_SECRET` / `FILES_SECRET`) or from the user.
- If decryption fails on a passphrase, ask the user — do not guess.

## Command reference

| Command                                      | Purpose                                                               |
| -------------------------------------------- | --------------------------------------------------------------------- |
| `envx init`                                  | First-run setup: discover envs, write `.envxrc`/`.gitignore`, secrets |
| `envx encrypt -e <stage>` / `--all`          | Encrypt env files (registered files ride along)                       |
| `envx decrypt -e <stage>` / `--all`          | Decrypt env files (registered files ride along)                       |
| `envx run -e <stage> -- <cmd>`               | Run command with decrypted vars in memory                             |
| `envx create -e <stage>`                     | Create a new `.env.<stage>` file                                      |
| `envx copy -e <stage>`                       | Copy a stage file to plain `.env`                                     |
| `envx files add/remove/list/encrypt/decrypt` | Manage registered secret files                                        |
| `envx secret set/remove/list/sync`           | Edit variables inside `.env.<stage>.gpg` with no plaintext on disk    |
| `envx key init/rotate/recover`               | Initialize, rotate, or recover local GPG passphrases                  |
| `envx config show/ignore/exclude/reset`      | Manage `.envxrc`                                                      |
| `envx list` / `envx status`                  | Inspect project state                                                 |
| `envx interactive`                           | Guided secret setup for `.envrc`                                      |
| `envx skill add/remove`                      | Install/remove this skill                                             |

Useful flags: `--dry-run` (preview) on `encrypt`/`decrypt`/`run`/`files`;
`--overwrite` on `decrypt`; `-c/--cwd <path>` on every command.
