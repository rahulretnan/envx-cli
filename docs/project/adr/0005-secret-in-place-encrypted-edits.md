---
Status: Accepted
Date: 2026-12-07
---

# ADR 0005 — `envx secret` edits `.env.<stage>.gpg` in place

## Context

Users want to add or change one variable without decrypting a whole `.env.<stage>`
to disk, editing it, and re-encrypting. Combined with `envx run` (ADR 0004) this
removes the need for any plaintext env file in a project.

## Decision

- **Storage**: reuse `.env.<stage>.gpg`. No separate vault format, so `run`,
  `decrypt`, `copy`, and existing team workflows keep working unchanged.
- **In-memory edit**: decrypt to a string, change a single entry, re-encrypt by
  piping plaintext to gpg on stdin with the passphrase on fd 3. Output goes to a
  sibling temp file that is renamed over the original.
- **Resolution**: the nearest stage file from cwd up to the project root wins;
  new files go to the project root. `run -e` was changed to use the same upward
  walk (previously cwd-only), which only turns a former error into a match.
- **Plaintext sibling**: when `.env.<stage>` exists and differs from the `.gpg`,
  refuse to edit, show a key-level diff, and require the user to pick which side
  wins (interactive prompt, `--sync-from`, or `envx secret sync`).
- **Values** are never accepted in argv (prompt or `--stdin` only) and are encoded
  so dotenv + dotenv-expand read back exactly the input.

## Consequences

**Positive**

- No plaintext on disk for routine edits; values stay out of shell history.
- Fully compatible with existing encrypted files.

**Negative**

- Listing variable names requires decrypting (names are not stored in clear).
- The diverged-copy check compares raw text, so comment-only differences also
  block edits until synced (reported as "formatting differs").
- Passing the passphrase via `--passphrase-fd 3` with a fourth Node stdio pipe
  is POSIX-specific (macOS/Linux); native Windows `gpg.exe` generally does not
  inherit fd 3.
