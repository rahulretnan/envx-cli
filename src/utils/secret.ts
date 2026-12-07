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
// quoted values that span multiple lines (e.g. PEM keys).
const ENTRY_PATTERN =
  /^[ \t]*(export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*(?:'(?:\\'|[^'])*'|"(?:\\"|[^"])*"|`(?:\\`|[^`])*`|[^\r\n]*)[^\r\n]*/gm;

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
   * Encode a raw value so it parses back to exactly the same string.
   * `$` is always escaped because dotenv-expand expands it in every quote
   * style. Returns null when no quoting style round-trips.
   */
  static encodeValue(value: string): string | null {
    const escaped = value.replace(/\$/g, '\\$');
    const candidates = [
      `"${escaped.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`,
      `'${escaped}'`,
      `\`${escaped}\``,
      `"${escaped}"`,
    ];

    for (const candidate of candidates) {
      const parsed = this.parseAsRun(`__ENVX_PROBE__=${candidate}\n`);
      if (parsed.__ENVX_PROBE__ === value) {
        return candidate;
      }
    }
    return null;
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
    const onlyInPlain = Object.keys(a).filter(k => !(k in b));
    const onlyInEncrypted = Object.keys(b).filter(k => !(k in a));
    const changed = Object.keys(a).filter(k => k in b && a[k] !== b[k]);
    const formattingOnly =
      plain !== encrypted &&
      onlyInPlain.length === 0 &&
      onlyInEncrypted.length === 0 &&
      changed.length === 0;
    return { onlyInPlain, onlyInEncrypted, changed, formattingOnly };
  }
}
