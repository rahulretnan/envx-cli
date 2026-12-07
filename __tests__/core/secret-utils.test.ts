import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { FileUtils } from '../../src/utils/file';
import { SecretUtils } from '../../src/utils/secret';

describe('SecretUtils', () => {
  describe('isValidKey', () => {
    it.each(['DB_URL', '_PRIVATE', 'a1'])('accepts %s', key => {
      expect(SecretUtils.isValidKey(key)).toBe(true);
    });

    it.each(['1ABC', 'WITH-DASH', 'has space', '', 'A.B'])(
      'rejects %s',
      key => {
        expect(SecretUtils.isValidKey(key)).toBe(false);
      }
    );
  });

  describe('encodeValue', () => {
    it.each([
      ['plain', 'hunter2'],
      ['dollar sign', 'p@ss$word'],
      ['braced reference', 'x${HOME}y'],
      ['double quotes', 'say "hi"'],
      ['single quotes', "it's"],
      ['both quote styles', `a"b'c`],
      ['hash', 'has # hash'],
      ['surrounding spaces', '  padded  '],
      ['newlines', '-----BEGIN-----\nabc\n-----END-----'],
      ['literal backslash-n', 'C:\\new\\path'],
      ['equals signs', 'a=b=c'],
      ['trailing backslash', 'trailing\\'],
      ['windows path with trailing backslash', 'C:\\new\\path\\'],
      ['all three quote styles', 'it\'s "quoted" `tick`'],
      ['multiline with quotes', 'line1\n"line2"\n\'line3\''],
    ])('round-trips a value with %s', (_label, value) => {
      const encoded = SecretUtils.encodeValue(value);
      expect(encoded).not.toBeNull();
      const content = `K=${encoded}\nNEXT="ok"\nTAIL=x"\n`;
      const parsed = SecretUtils.parseAsRun(content);
      expect(parsed.K).toBe(value);
      expect(parsed.NEXT).toBe('ok');
      expect(parsed.TAIL).toBe('x"');
      expect(SecretUtils.findEntries(content).map(e => e.key)).toEqual([
        'K',
        'NEXT',
        'TAIL',
      ]);
    });

    it('avoids unescaped internal quotes when a clean quote style works', () => {
      expect(SecretUtils.encodeValue('say "hi"')).toBe('\'say "hi"\'');
    });

    it('returns null when no encoding is safe alongside neighboring lines', () => {
      expect(SecretUtils.encodeValue('foo # bar\\')).toBeNull();
    });

    it('round-trips through FileUtils.parseEnvContent like envx run', () => {
      const value = 'p@ss$HOME "x"';
      const encoded = SecretUtils.encodeValue(value);
      expect(FileUtils.parseEnvContent(`K=${encoded}\n`).K).toBe(value);
    });
  });

  describe('upsertEntry', () => {
    it('appends a new key, adding a missing trailing newline', () => {
      expect(SecretUtils.upsertEntry('A=1', 'B', '"2"')).toBe('A=1\nB="2"\n');
      expect(SecretUtils.upsertEntry('', 'B', '"2"')).toBe('B="2"\n');
    });

    it('replaces in place and keeps comments, order, and export prefix', () => {
      const content = '# db\nexport A=1 # old\nB=2\n';
      expect(SecretUtils.upsertEntry(content, 'A', '"9"')).toBe(
        '# db\nexport A="9"\nB=2\n'
      );
    });

    it('replaces a multiline value entirely', () => {
      const content = 'KEY="line1\nline2"\nNEXT=1\n';
      expect(SecretUtils.upsertEntry(content, 'KEY', '"x"')).toBe(
        'KEY="x"\nNEXT=1\n'
      );
    });

    it('replaces the last of duplicate definitions', () => {
      expect(SecretUtils.upsertEntry('A=1\nA=2\n', 'A', '"3"')).toBe(
        'A=1\nA="3"\n'
      );
    });

    it('ignores commented-out keys', () => {
      expect(SecretUtils.upsertEntry('# A=1\n', 'A', '"2"')).toBe(
        '# A=1\nA="2"\n'
      );
    });
  });

  describe('removeEntry', () => {
    it('removes every definition and its line break', () => {
      const result = SecretUtils.removeEntry('A=1\nB=2\nA=3\n', 'A');
      expect(result).toEqual({ content: 'B=2\n', removed: 2 });
    });

    it('removes a multiline value without touching neighbours', () => {
      const result = SecretUtils.removeEntry(
        '# keep\nPEM="a\nb"\nNEXT=1\n',
        'PEM'
      );
      expect(result.content).toBe('# keep\nNEXT=1\n');
    });

    it('reports zero when the key is absent', () => {
      expect(SecretUtils.removeEntry('A=1\n', 'B').removed).toBe(0);
    });

    it('does not swallow following entries when a quoted value ends with a backslash', () => {
      const content = 'K="trailing\\"\nOTHER=1\nQUOTED="abc"\n';
      expect(SecretUtils.findEntries(content).map(e => e.key)).toEqual([
        'K',
        'OTHER',
        'QUOTED',
      ]);
      expect(SecretUtils.removeEntry(content, 'K')).toEqual({
        content: 'OTHER=1\nQUOTED="abc"\n',
        removed: 1,
      });
      expect(SecretUtils.upsertEntry(content, 'K', '"fixed"')).toBe(
        'K="fixed"\nOTHER=1\nQUOTED="abc"\n'
      );
    });

    it('handles CRLF line endings without corrupting neighbors', () => {
      const content = 'A=1\r\nB=2\r\n';
      expect(SecretUtils.upsertEntry(content, 'A', '"9"')).toBe(
        'A="9"\r\nB=2\r\n'
      );
      expect(SecretUtils.removeEntry(content, 'A')).toEqual({
        content: 'B=2\r\n',
        removed: 1,
      });
    });
  });

  describe('listKeys', () => {
    it('returns names only, de-duplicated, in file order', () => {
      expect(SecretUtils.listKeys('B=1\n# C=2\nA="x"\nB=3\n')).toEqual([
        'B',
        'A',
      ]);
    });
  });

  describe('diffEnv', () => {
    it('classifies added, removed, and changed keys', () => {
      expect(SecretUtils.diffEnv('A=1\nB=2\nC=3\n', 'B=2\nC=4\nD=5\n')).toEqual(
        {
          onlyInPlain: ['A'],
          onlyInEncrypted: ['D'],
          changed: ['C'],
          formattingOnly: false,
        }
      );
    });

    it('flags formatting-only differences', () => {
      expect(SecretUtils.diffEnv('# c\nA=1\n', 'A=1\n').formattingOnly).toBe(
        true
      );
    });

    it('handles keys matching Object.prototype names', () => {
      expect(SecretUtils.diffEnv('constructor=1\n', 'A=2\n')).toEqual({
        onlyInPlain: ['constructor'],
        onlyInEncrypted: ['A'],
        changed: [],
        formattingOnly: false,
      });
    });
  });
});

describe('FileUtils.resolveStageDirUpward', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'envx-upward-'))
    );
    await fs.ensureDir(path.join(root, '.git'));
    await fs.ensureDir(path.join(root, 'apps/web/src'));
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  it('finds the root file from a nested directory', async () => {
    await fs.writeFile(path.join(root, '.env.production.gpg'), 'x');
    const found = await FileUtils.resolveStageDirUpward(
      'production',
      path.join(root, 'apps/web/src')
    );
    expect(found.dir).toBe(root);
    expect(found.encryptedExists).toBe(true);
    expect(found.plainExists).toBe(false);
  });

  it('prefers the nearest package-local file', async () => {
    await fs.writeFile(path.join(root, '.env.production.gpg'), 'x');
    await fs.writeFile(path.join(root, 'apps/web/.env.production'), 'A=1');
    const found = await FileUtils.resolveStageDirUpward(
      'production',
      path.join(root, 'apps/web/src')
    );
    expect(found.dir).toBe(path.join(root, 'apps/web'));
    expect(found.plainExists).toBe(true);
  });

  it('falls back to the project root when nothing exists', async () => {
    const found = await FileUtils.resolveStageDirUpward(
      'staging',
      path.join(root, 'apps/web/src')
    );
    expect(found.dir).toBe(root);
    expect(found.encryptedExists || found.plainExists).toBe(false);
  });

  it('does not walk above the project root', async () => {
    await fs.writeFile(path.join(root, '.env.production.gpg'), 'x');
    const nestedRoot = path.join(root, 'apps/web');
    await fs.writeFile(path.join(nestedRoot, '.git'), 'gitdir: elsewhere');
    const found = await FileUtils.resolveStageDirUpward(
      'production',
      path.join(nestedRoot, 'src')
    );
    expect(found.dir).toBe(nestedRoot);
    expect(found.encryptedExists).toBe(false);
  });

  it('resolveStageFileUpward prefers the encrypted variant', async () => {
    await fs.writeFile(path.join(root, '.env.production'), 'A=1');
    await fs.writeFile(path.join(root, '.env.production.gpg'), 'x');
    const file = await FileUtils.resolveStageFileUpward(
      'production',
      path.join(root, 'apps')
    );
    expect(file).toEqual({
      path: path.join(root, '.env.production.gpg'),
      encrypted: true,
    });
  });
});
