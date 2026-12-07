import * as dotenv from 'dotenv';
import { expand } from 'dotenv-expand';

export interface EnvEntry {
  key: string;
  /** Offset of the first character of the entry's line. */
  start: number;
  /** Offset just past the entry (end of its last line, before the newline). */
  end: number;
  exported: boolean;
}

export interface EnvDiff {
  onlyInPlain: string[];
  onlyInEncrypted: string[];
  changed: string[];
  /** True when the parsed values match but the raw text does not. */
  formattingOnly: boolean;
}

// Mirrors dotenv's line grammar closely enough to locate entries, including
// quoted values that span multiple lines (e.g. PEM keys). Anchoring the tail
// to an optional comment + line end prevents a quoted value ending in `\` from
// swallowing subsequent lines.
const ENTRY_PATTERN =
  /^[ \t]*(export[ \t]+)?([\w.-]+)[ \t]*(?:=|:(?=[ \t]))[ \t]*(?:'(?:\\'|[^'])*'|"(?:\\"|[^"])*"|`(?:\\`|[^`])*`|[^#\r\n]*)[ \t]*(?:#[^\r\n]*)?(?=\r?$)/gm;

const AMBIGUOUS_ENTRY =
  /\\['"`][ \t]*\r?\n(?:[\s\S]*\n)?[ \t]*(?:export[ \t]+)?[\w.-]+[ \t]*(?:=|:[ \t])/;

const PROBE_NEIGHBORS: ReadonlyArray<[string, string]> = [
  ['__ENVX_NEXT__="ok"', 'ok'],
  ["__ENVX_NEXT__='ok'", 'ok'],
  ['__ENVX_NEXT__=`ok`', 'ok'],
  ['__ENVX_NEXT__=x"', 'x"'],
  ["__ENVX_NEXT__=x'", "x'"],
  ['__ENVX_NEXT__=x`', 'x`'],
];

/**
 * Pure helpers for editing `.env` content in memory. `envx secret` uses
 * these on decrypted text so plaintext never has to be written to disk.
 */
export class SecretUtils {
  static readonly KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

  static isValidKey(key: string): boolean {
    return this.KEY_PATTERN.test(key);
  }

  /**
   * Parse content exactly as `envx run` does (dotenv + dotenv-expand), but
   * against an empty environment so the result depends only on the text.
   */
  static parseAsRun(content: string): Record<string, string> {
    const parsed = dotenv.parse(content);
    expand({ parsed, processEnv: {} });
    return parsed;
  }

  /**
   * Encode a raw value so it parses back to exactly the same string without
   * interfering with neighboring entries in either dotenv or `findEntries`.
   * `$` is always escaped because dotenv-expand expands it in every quote
   * style. Returns null when no quoting style round-trips safely.
   */
  static encodeValue(value: string): string | null {
    const escaped = value.replace(/\$/g, '\\$');
    const doubleEscaped = escaped.replace(/\r/g, '\\r').replace(/\n/g, '\\n');

    const candidates: string[] = [];
    // Prefer quoting styles that contain neither their own quote character
    // nor a trailing backslash (which dotenv's regex treats as escaping the
    // closing quote).
    if (!doubleEscaped.includes('"') && !doubleEscaped.endsWith('\\')) {
      candidates.push(`"${doubleEscaped}"`);
    }
    if (!escaped.includes("'") && !escaped.endsWith('\\')) {
      candidates.push(`'${escaped}'`);
    }
    if (!escaped.includes('`') && !escaped.endsWith('\\')) {
      candidates.push(`\`${escaped}\``);
    }
    // Unquoted handles values ending in a literal backslash (e.g. `C:\path\`)
    // or mixing all three quote styles when there are no hashes/newlines/edge spaces.
    candidates.push(escaped);
    // Permissive quoted fallbacks (validated against the multi-line probe below).
    candidates.push(
      `"${doubleEscaped}"`,
      `'${escaped}'`,
      `\`${escaped}\``,
      `"${escaped}"`
    );

    const seen = new Set<string>();
    for (const candidate of candidates) {
      if (seen.has(candidate)) {
        continue;
      }
      seen.add(candidate);
      if (this.probeEncoded(candidate, value)) {
        return candidate;
      }
    }
    return null;
  }

  private static probeEncoded(candidate: string, expected: string): boolean {
    for (const [neighborLine, expectedNext] of PROBE_NEIGHBORS) {
      const probe = `__ENVX_PROBE__=${candidate}\n${neighborLine}\n`;
      const parsed = dotenv.parse(probe);
      expand({
        parsed,
        processEnv: { HOME: '/envx-probe-home', USER: 'envx-probe-user' },
      });

      if (
        parsed.__ENVX_PROBE__ !== expected ||
        parsed.__ENVX_NEXT__ !== expectedNext
      ) {
        return false;
      }

      const entries = this.findEntries(probe);
      if (
        entries.length !== 2 ||
        entries[0].key !== '__ENVX_PROBE__' ||
        entries[1].key !== '__ENVX_NEXT__'
      ) {
        return false;
      }
    }
    return true;
  }

  static findEntries(content: string): EnvEntry[] {
    const entries: EnvEntry[] = [];
    ENTRY_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = ENTRY_PATTERN.exec(content)) !== null) {
      if (match[0].length === 0) {
        ENTRY_PATTERN.lastIndex++;
        continue;
      }
      entries.push({
        key: match[2],
        start: match.index,
        end: match.index + match[0].length,
        exported: Boolean(match[1]),
      });
    }
    return entries;
  }

  /** Key names in file order, de-duplicated. Never returns values. */
  static listKeys(content: string): string[] {
    return Object.keys(dotenv.parse(content));
  }

  /** Refuse edits when an escaped quote could hide a separate assignment. */
  static canEdit(content: string, key: string): boolean {
    const entries = this.findEntries(content).filter(
      entry => entry.key === key
    );
    if (entries.length === 0) {
      return !this.listKeys(content).includes(key);
    }
    return entries.every(
      entry => !AMBIGUOUS_ENTRY.test(content.slice(entry.start, entry.end))
    );
  }

  /**
   * Set `key` to an already-encoded value. Replaces the last definition
   * in place (dotenv's last-wins rule) so comments and order survive;
   * appends when the key is new.
   */
  static upsertEntry(content: string, key: string, encoded: string): string {
    const matches = this.findEntries(content).filter(e => e.key === key);
    const last = matches[matches.length - 1];

    if (last) {
      const line = `${last.exported ? 'export ' : ''}${key}=${encoded}`;
      return content.slice(0, last.start) + line + content.slice(last.end);
    }

    const prefix = content === '' || content.endsWith('\n') ? '' : '\n';
    return `${content}${prefix}${key}=${encoded}\n`;
  }

  /** Remove every definition of `key`, including its line break. */
  static removeEntry(
    content: string,
    key: string
  ): { content: string; removed: number } {
    const matches = this.findEntries(content).filter(e => e.key === key);
    let next = content;
    for (const entry of [...matches].reverse()) {
      let end = entry.end;
      if (next.startsWith('\r\n', end)) {
        end += 2;
      } else if (next[end] === '\n') {
        end += 1;
      }
      next = next.slice(0, entry.start) + next.slice(end);
    }
    return { content: next, removed: matches.length };
  }

  /** Compare two env texts by key; values are compared, never returned. */
  static diffEnv(plain: string, encrypted: string): EnvDiff {
    const a = dotenv.parse(plain);
    const b = dotenv.parse(encrypted);
    const has = (obj: Record<string, string>, key: string) =>
      Object.prototype.hasOwnProperty.call(obj, key);
    const onlyInPlain = Object.keys(a).filter(k => !has(b, k));
    const onlyInEncrypted = Object.keys(b).filter(k => !has(a, k));
    const changed = Object.keys(a).filter(k => has(b, k) && a[k] !== b[k]);
    const formattingOnly =
      plain !== encrypted &&
      onlyInPlain.length === 0 &&
      onlyInEncrypted.length === 0 &&
      changed.length === 0;
    return { onlyInPlain, onlyInEncrypted, changed, formattingOnly };
  }
}
