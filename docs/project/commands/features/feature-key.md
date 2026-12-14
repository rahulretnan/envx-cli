---
Status: Implemented
Version: 1.0
Owner: Rahul Retnan
Last Updated: 2026-12-10
Module: Commands
---

# Feature: `envx key`

## Summary

Initialize missing `FILES_SECRET`, rotate `.envrc` GPG passphrases alongside
their encrypted files, and recover interrupted replacements. Source:
`src/commands/key.ts`, transaction engine in `src/utils/key-transaction.ts`,
streaming GPG helper in `src/utils/rotate-gpg.ts`.

## Usage

```bash
envx key init --files                   # Add a missing FILES_SECRET additively
envx key rotate --all --dry-run         # Preview passphrase names and file paths
envx key rotate -e production           # Rotate stage + stage-bound files
envx key rotate --files                 # Rotate FILES_SECRET + global files
envx key rotate --all                   # Rotate every managed group in project
envx key recover [--force]              # Roll back or clean up interrupted run
```

## Flags

| Flag                        | Subcommands      | Meaning                                                                  |
| --------------------------- | ---------------- | ------------------------------------------------------------------------ |
| `--files`                   | `init`, `rotate` | Target `FILES_SECRET` and global registered files.                       |
| `-e, --environment <stage>` | `rotate`         | Target `<STAGE>_SECRET`, stage `.env.*.gpg`, and stage-bound files.      |
| `--all`                     | `rotate`         | Target every managed stage and global file group in the current project. |
| `--dry-run`                 | `rotate`         | Print passphrase names and affected ciphertext paths without editing.    |
| `--yes`                     | `rotate`         | Confirm scope without prompting (required in non-interactive shells).    |
| `-f, --force`               | `recover`        | Override active-PID check after crash/reboot PID reuse.                  |
| `-c, --cwd <path>`          | all              | Working directory used to locate the project root.                       |

## Behavior

1. **Additive `FILES_SECRET` init** — `key init --files` preserves existing
   `.envrc` lines and line endings, writes `.envrc` with mode `0o600`, ensures
   `.envrc` is Git-ignored (creating `.gitignore` with `0o644` if needed), and
   refuses if `FILES_SECRET` or global ciphertext already exists.
2. **Scoped rotation** — `key rotate` requires exactly one of `-e <stage>`,
   `--files`, or `--all`, validates `-e` with `FileUtils.isValidEnvironmentName`,
   and skips nested child projects with their own `.envxrc`/`.envrc`/`.git`.
3. **Streamed re-encryption & verification** — `reencrypt()` streams decrypted
   bytes directly into `gpg --symmetric` (no plaintext files written, binary
   safe) and re-decrypts the staged output with `--no-symkey-cache` to verify
   its SHA-256 hash matches byte for byte. Requires POSIX GPG pipes (macOS,
   Linux, WSL).
4. **Journaled replacement & recovery** — `KeyTransaction` keeps backups and
   `journal.json` in private Git metadata (`<git-dir>/envx-keys-<hash>`) or
   `.envx-key-rotation` (non-Git). Any failure before commit leaves every file
   untouched; interruption during replacement is rolled back or cleaned up via
   `envx key recover`.
5. **Interactive setup alignment** — `envx interactive` now offers the same
   generate-or-custom prompt for `FILES_SECRET`, and skips the empty environment
   summary when setting up a files-only project.

## Exit codes

`2` invalid args/scope, missing `--yes`, or Git-tracked `.envrc` · `3` project
file, lock, or recovery error · `4` GPG missing, decrypt/re-encrypt, or
verification failure · `5` user cancelled.

## Tests

- `__tests__/integration/key.test.ts` — real GPG tests for `key init --files`,
  binary file rotation, nested-project isolation, wrong passphrase rollback,
  SIGKILL mid-replacement recovery, validation/flags/tracking checks, and
  `recover --force`.
- `__tests__/core/files-ridealong.test.ts` — interactive `FILES_SECRET`
  generation and files-only `setupEnvrc` flow.

## Related

[feature-files](./feature-files.md) ·
[feature-interactive](./feature-interactive.md) ·
[feature-secret](./feature-secret.md)

## Changelog

| Version | Date       | Changes                                              |
| ------- | ---------- | ---------------------------------------------------- |
| 1.0     | 2026-12-10 | Initial — `envx key init/rotate/recover` implemented |
