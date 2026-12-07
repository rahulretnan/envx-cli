import { execFileSync, execSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import {
  executeSecretList,
  executeSecretRemove,
  executeSecretSet,
  executeSecretSync,
} from '../../src/commands/secret';
import { ExitCode } from '../../src/types';
import { ExecUtils } from '../../src/utils/exec';
import { FileUtils } from '../../src/utils/file';
import { InteractiveUtils } from '../../src/utils/interactive';

let hasGpg = true;
try {
  execSync('gpg --version', { stdio: 'pipe' });
} catch {
  hasGpg = false;
}
const gpgDescribe = hasGpg ? describe : describe.skip;

const PASS = 'test-pass-123';

gpgDescribe('envx secret (with real gpg)', () => {
  let root: string;
  let encPath: string;
  let plainPath: string;

  const decrypt = () => {
    const result = ExecUtils.decryptFileToString(encPath, PASS);
    expect(result.success).toBe(true);
    return result.content ?? '';
  };

  const seed = async (content: string) => {
    const result = await ExecUtils.encryptStringToFile(content, encPath, PASS);
    expect(result.success).toBe(true);
  };

  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'envx-secret-'))
    );
    await fs.writeFile(
      path.join(root, '.envrc'),
      `export PRODUCTION_SECRET="${PASS}"\n`
    );
    encPath = path.join(root, '.env.production.gpg');
    plainPath = path.join(root, '.env.production');
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(InteractiveUtils, 'isInteractive').mockReturnValue(true);
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  describe('ExecUtils.encryptStringToFile', () => {
    it('writes ciphertext only and leaves no temp file', async () => {
      await seed('A=1\n');
      expect(decrypt()).toBe('A=1\n');
      expect(await fs.readdir(root)).toEqual(
        expect.not.arrayContaining([expect.stringMatching(/\.tmp-/)])
      );
      expect((await fs.readFile(encPath)).includes('A=1')).toBe(false);
    });

    it('keeps the existing file when encryption fails', async () => {
      await seed('A=1\n');
      const result = await ExecUtils.encryptStringToFile(
        'A=2\n',
        path.join(root, 'missing-dir', 'x.gpg'),
        PASS
      );
      expect(result.success).toBe(false);
      expect(decrypt()).toBe('A=1\n');
    });
  });

  describe('set', () => {
    it('prompts for the value and creates the encrypted file', async () => {
      jest
        .spyOn(InteractiveUtils, 'promptSecretValue')
        .mockResolvedValue('p@ss$word');
      await executeSecretSet('DB_PASSWORD', {
        environment: 'production',
        cwd: root,
      });
      expect(decrypt()).toBe('DB_PASSWORD="p@ss\\$word"\n');
      expect(await fs.pathExists(plainPath)).toBe(false);
    });

    it('asks before overwriting and leaves the file alone when declined', async () => {
      await seed('A=1\n');
      jest.spyOn(InteractiveUtils, 'confirmOperation').mockResolvedValue(false);
      const prompt = jest.spyOn(InteractiveUtils, 'promptSecretValue');
      await expect(
        executeSecretSet('A', { environment: 'production', cwd: root })
      ).rejects.toMatchObject({ exitCode: ExitCode.USER_CANCELLED });
      expect(prompt).not.toHaveBeenCalled();
      expect(decrypt()).toBe('A=1\n');
    });

    it('leaves diverged files untouched when overwrite is declined after picking sync direction', async () => {
      await seed('A=1\n');
      await fs.writeFile(plainPath, 'A=2\nEXTRA=3\n');
      jest
        .spyOn(InteractiveUtils, 'selectSyncDirection')
        .mockResolvedValue('encrypted');
      jest.spyOn(InteractiveUtils, 'confirmOperation').mockResolvedValue(false);

      await expect(
        executeSecretSet('A', { environment: 'production', cwd: root })
      ).rejects.toMatchObject({ exitCode: ExitCode.USER_CANCELLED });
      expect(decrypt()).toBe('A=1\n');
      expect(await fs.readFile(plainPath, 'utf-8')).toBe('A=2\nEXTRA=3\n');
    });

    it('does not write to .envrc if value entry fails for a brand-new stage', async () => {
      jest
        .spyOn(InteractiveUtils, 'promptSecret')
        .mockResolvedValue('generated-secret');
      jest.spyOn(InteractiveUtils, 'confirmOperation').mockResolvedValue(true);
      jest
        .spyOn(InteractiveUtils, 'promptSecretValue')
        .mockResolvedValue('foo # bar\\');

      await expect(
        executeSecretSet('A', { environment: 'staging', cwd: root })
      ).rejects.toMatchObject({ exitCode: ExitCode.INVALID_ARGS });

      const envrc = await fs.readFile(path.join(root, '.envrc'), 'utf-8');
      expect(envrc).not.toContain('STAGING_SECRET');
      expect(await fs.pathExists(path.join(root, '.env.staging.gpg'))).toBe(
        false
      );
    });

    it('round-trips a custom passphrase through envx and the shell', async () => {
      const customPass = 'p@ss\'"$word`literal`\\';
      jest
        .spyOn(InteractiveUtils, 'promptSecret')
        .mockResolvedValue(customPass);
      jest.spyOn(InteractiveUtils, 'confirmOperation').mockResolvedValue(true);
      jest.spyOn(InteractiveUtils, 'promptSecretValue').mockResolvedValue('v');

      await executeSecretSet('A', { environment: 'staging', cwd: root });

      const envrc = path.join(root, '.envrc');
      expect(
        execFileSync(
          'sh',
          ['-c', '. "$1" && printf %s "$STAGING_SECRET"', 'sh', envrc],
          {
            encoding: 'utf-8',
          }
        )
      ).toBe(customPass);
      expect((await FileUtils.readEnvrcNearest(root)).STAGING_SECRET).toBe(
        customPass
      );
    });

    it('prompts for the stage when -e is omitted', async () => {
      const select = jest
        .spyOn(InteractiveUtils, 'selectOrCreateEnvironment')
        .mockResolvedValue('production');
      jest.spyOn(InteractiveUtils, 'promptSecretValue').mockResolvedValue('v');
      await executeSecretSet('A', { cwd: root });
      expect(select).toHaveBeenCalledWith(
        expect.any(Array),
        expect.any(String),
        true
      );
      expect(decrypt()).toBe('A="v"\n');
    });

    it('generates and saves a passphrase for a brand-new stage', async () => {
      jest
        .spyOn(InteractiveUtils, 'promptSecret')
        .mockResolvedValue('generated-secret');
      jest.spyOn(InteractiveUtils, 'confirmOperation').mockResolvedValue(true);
      jest.spyOn(InteractiveUtils, 'promptSecretValue').mockResolvedValue('v');
      await executeSecretSet('A', { environment: 'staging', cwd: root });

      const envrc = await fs.readFile(path.join(root, '.envrc'), 'utf-8');
      expect(envrc).toContain('export PRODUCTION_SECRET=');
      expect(envrc).toContain('export STAGING_SECRET="generated-secret"');
      const result = ExecUtils.decryptFileToString(
        path.join(root, '.env.staging.gpg'),
        'generated-secret'
      );
      expect(result.content).toBe('A="v"\n');
    });

    it('updates the plaintext copy too when both are in sync', async () => {
      await seed('A=1\n');
      await fs.writeFile(plainPath, 'A=1\n');
      jest.spyOn(InteractiveUtils, 'promptSecretValue').mockResolvedValue('v');
      await executeSecretSet('B', { environment: 'production', cwd: root });
      expect(decrypt()).toBe('A=1\nB="v"\n');
      expect(await fs.readFile(plainPath, 'utf-8')).toBe('A=1\nB="v"\n');
    });

    it('lets the chosen side win when copies diverge, then applies the edit', async () => {
      await seed('A=1\n');
      await fs.writeFile(plainPath, 'A=1\nEXTRA=2\n');
      jest
        .spyOn(InteractiveUtils, 'selectSyncDirection')
        .mockResolvedValue('encrypted');
      jest.spyOn(InteractiveUtils, 'promptSecretValue').mockResolvedValue('v');
      await executeSecretSet('B', { environment: 'production', cwd: root });
      expect(decrypt()).toBe('A=1\nB="v"\n');
      expect(await fs.readFile(plainPath, 'utf-8')).toBe('A=1\nB="v"\n');
    });

    it('changes nothing when the sync prompt is cancelled', async () => {
      await seed('A=1\n');
      await fs.writeFile(plainPath, 'A=2\n');
      jest
        .spyOn(InteractiveUtils, 'selectSyncDirection')
        .mockResolvedValue('cancel');
      await expect(
        executeSecretSet('B', { environment: 'production', cwd: root })
      ).rejects.toMatchObject({ exitCode: ExitCode.USER_CANCELLED });
      expect(decrypt()).toBe('A=1\n');
      expect(await fs.readFile(plainPath, 'utf-8')).toBe('A=2\n');
    });

    it('fails on a wrong passphrase without touching the file', async () => {
      await seed('A=1\n');
      const before = await fs.readFile(encPath);
      await expect(
        executeSecretSet('B', {
          environment: 'production',
          cwd: root,
          passphrase: 'wrong-pass',
        })
      ).rejects.toMatchObject({ exitCode: ExitCode.GPG_ERROR });
      expect((await fs.readFile(encPath)).equals(before)).toBe(true);
    });
  });

  describe('remove', () => {
    it('removes definitions using dotenv colon syntax', async () => {
      await seed('A: old\nB=2\n');
      await executeSecretRemove('A', {
        environment: 'production',
        cwd: root,
        yes: true,
      });
      expect(decrypt()).toBe('B=2\n');
    });

    it('refuses edits that might swallow separate assignments', async () => {
      const original = 'A="trailing\\"\nB=2\nC=x"\n';
      await seed(original);
      const options = { environment: 'production', cwd: root };
      await expect(
        executeSecretRemove('A', { ...options, yes: true })
      ).rejects.toMatchObject({
        exitCode: ExitCode.FILE_ERROR,
      });
      await expect(
        executeSecretSet('A', { ...options, force: true })
      ).rejects.toMatchObject({
        exitCode: ExitCode.FILE_ERROR,
      });
      expect(decrypt()).toBe(original);
    });

    it('removes after the name is typed back', async () => {
      await seed('A=1\nB=2\n');
      jest.spyOn(InteractiveUtils, 'confirmByTyping').mockResolvedValue(true);
      await executeSecretRemove('A', { environment: 'production', cwd: root });
      expect(decrypt()).toBe('B=2\n');
    });

    it('refuses when the typed name does not match', async () => {
      await seed('A=1\n');
      jest.spyOn(InteractiveUtils, 'confirmByTyping').mockResolvedValue(false);
      await expect(
        executeSecretRemove('A', { environment: 'production', cwd: root })
      ).rejects.toMatchObject({ exitCode: ExitCode.USER_CANCELLED });
      expect(decrypt()).toBe('A=1\n');
    });

    it('errors when the stage has no file', async () => {
      await expect(
        executeSecretRemove('A', { environment: 'staging', cwd: root })
      ).rejects.toMatchObject({ exitCode: ExitCode.FILE_ERROR });
    });

    it('only offers stages with visible env files when -e is omitted', async () => {
      await seed('A=1\n');
      await fs.writeJson(path.join(root, '.envxrc'), {
        environments: ['production', 'staging', 'development'],
      });
      const select = jest
        .spyOn(InteractiveUtils, 'selectOrCreateEnvironment')
        .mockResolvedValue('production');
      jest.spyOn(InteractiveUtils, 'confirmByTyping').mockResolvedValue(true);

      await executeSecretRemove('A', { cwd: root });
      expect(select).toHaveBeenCalledWith(
        ['production'],
        expect.any(String),
        false
      );
    });

    it('errors with FILE_ERROR when -e is omitted and no env files exist', async () => {
      await expect(
        executeSecretRemove('A', { cwd: root })
      ).rejects.toMatchObject({ exitCode: ExitCode.FILE_ERROR });
    });
  });

  describe('sync', () => {
    it('encrypts a plaintext-only stage when confirmed', async () => {
      await fs.writeFile(plainPath, 'A=1\n');
      jest.spyOn(InteractiveUtils, 'confirmOperation').mockResolvedValue(true);
      await executeSecretSync({ environment: 'production', cwd: root });
      expect(decrypt()).toBe('A=1\n');
    });

    it('overwrites plaintext from the encrypted copy with --from encrypted', async () => {
      await seed('A=1\n');
      await fs.writeFile(plainPath, 'A=2\n');
      await executeSecretSync({
        environment: 'production',
        cwd: root,
        from: 'encrypted',
      });
      expect(await fs.readFile(plainPath, 'utf-8')).toBe('A=1\n');
    });
  });

  describe('list', () => {
    it('never prints values', async () => {
      await seed('A=super-secret-value\n');
      await executeSecretList({ environment: 'production', cwd: root });
      const printed = (console.log as jest.Mock).mock.calls.flat().join('\n');
      expect(printed).toContain('A');
      expect(printed).not.toContain('super-secret-value');
    });

    it('fails with GPG_ERROR when -e is given with a wrong passphrase', async () => {
      await seed('A=1\n');
      await expect(
        executeSecretList({
          environment: 'production',
          cwd: root,
          passphrase: 'wrong',
        })
      ).rejects.toMatchObject({ exitCode: ExitCode.GPG_ERROR });
    });

    it('fails with INVALID_ARGS when -e is given with no passphrase in non-interactive mode', async () => {
      await seed('A=1\n');
      await fs.remove(path.join(root, '.envrc'));
      jest.spyOn(InteractiveUtils, 'isInteractive').mockReturnValue(false);
      await expect(
        executeSecretList({ environment: 'production', cwd: root })
      ).rejects.toMatchObject({ exitCode: ExitCode.INVALID_ARGS });
    });
  });
});
