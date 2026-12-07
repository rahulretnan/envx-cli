---
Status: Implemented
Version: 1.1
Owner: Rahul Retnan
Last Updated: 2026-12-07
Module: Commands
---

# Feature: `envx secret`

## Summary

Set, remove, and list variables inside `.env.<stage>.gpg` without writing a
plaintext file. Together with `envx run`, a project can work without a raw `.env`
at all. Source: `src/commands/secret.ts`, pure helpers in `src/utils/secret.ts`.

## Usage

```bash
envx secret set DATABASE_URL -e production          # masked prompt
cat key.pem | envx secret set KEY -e prod --stdin   # pipe a value (CI, multiline)
envx secret set API_KEY -e staging --force          # overwrite without asking
envx secret remove API_KEY -e staging               # type the name to confirm
envx secret rm API_KEY -e staging --yes             # skip confirmation
envx secret list                                    # variables × stages table
envx secret ls -e production                        # one stage
envx secret sync -e production [--from plain|encrypted]
```

## Flags

| Flag                      | Subcommands     | Meaning                                                        |
| ------------------------- | --------------- | -------------------------------------------------------------- |
| `-e, --environment <env>` | all             | Stage. Prompted in a TTY when omitted; required otherwise.     |
| `--stdin`                 | `set`           | Read the value from stdin (one trailing newline stripped).     |
| `-f, --force`             | `set`           | Overwrite an existing variable without asking.                 |
| `-y, --yes`               | `remove`        | Skip the typed confirmation.                                   |
| `--sync-from <side>`      | `set`, `remove` | Resolve a diverged plaintext copy first (`plain`/`encrypted`). |
| `--from <side>`           | `sync`          | Side that wins.                                                |
| `-p, --passphrase <pass>` | all             | Passphrase override.                                           |
| `-c, --cwd <path>`        | all             | Working directory.                                             |

## Behavior

1. **Stage file resolution** — `FileUtils.resolveStageDirUpward` walks from cwd to
   the project root and returns the first directory holding `.env.<stage>.gpg` or
   `.env.<stage>`; with none, the project root is the target for a new file.
   `envx run -e` uses the same walk (`resolveStageFileUpward`).
2. **Passphrase** — `-p` > `<STAGE>_SECRET` in the nearest `.envrc` > prompt. For a
   brand-new file, the prompt offers to generate one and append it to `.envrc`.
3. **Edit in memory** — decrypt with `decryptFileToString`, edit one entry with
   `SecretUtils.upsertEntry`/`removeEntry` (comments, order, `export` prefix
   preserved), re-encrypt with `ExecUtils.encryptStringToFile` (plaintext on stdin,
   passphrase on fd 3, temp file + rename).
4. **Value encoding** — `SecretUtils.encodeValue` escapes `$` and tries double,
   single, and backtick quoting, keeping the first that parses back (dotenv +
   dotenv-expand, as `run` does) to the exact input. No style round-trips ⇒ error.
5. **Plaintext sibling** — identical ⇒ updated alongside the `.gpg`. Different ⇒
   refuse, print a key-level diff (`+`/`-`/`~`, names only), then sync from the
   chosen side (prompt, `--sync-from`, or `secret sync`). Plaintext only ⇒ offer to
   encrypt it first. `list` only flags divergence.
6. **Non-interactive safety** — anything that would prompt (stage, value, overwrite,
   removal, sync direction, passphrase) fails with exit code 2 and the flag to use.

## AI agents

Anything an agent sees is stored in its transcript, so the bundled skill
(`skills/envx/SKILL.md`) tells agents to: hand real credentials to the user as a
command to run in their own terminal; generate values inside the pipe
(`openssl rand -hex 32 | envx secret set NAME -e <stage> --stdin`); set only
non-secret config directly; verify with `secret list` / `run --dry-run`; and never
print values. In a non-interactive shell `set` without `--stdin` exits 2 with a
message that says the same thing.

## Exit codes

`2` invalid input or missing flag in a non-interactive shell · `3` no stage file
(`remove`/`list -e`/`sync`) · `4` gpg missing, decrypt or encrypt failed ·
`5` user cancelled.

## Tests

- `__tests__/core/secret-utils.test.ts` — encoding round-trips, entry editing, diff,
  upward resolution.
- `__tests__/core/secret-command.test.ts` — real gpg, mocked prompts.
- `__tests__/integration/secret.test.ts` — built CLI, non-interactive flows,
  no-plaintext and monorepo checks.

## Related

[feature-run](./feature-run.md) ·
[adr/0005](../../adr/0005-secret-in-place-encrypted-edits.md) ·
[adr/0004](../../adr/0004-run-in-memory-decrypt.md)

## Changelog

| Version | Date       | Changes                                |
| ------- | ---------- | -------------------------------------- |
| 1.1     | 2026-12-07 | Single value prompt; AI agent guidance |
| 1.0     | 2026-12-07 | Initial — `envx secret` implemented    |
