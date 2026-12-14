import { spawnSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';

const cli = path.resolve(__dirname, '../../dist/index.js');
const supported =
  process.platform !== 'win32' && spawnSync('gpg', ['--version']).status === 0;
const cipherSuite = supported ? describe : describe.skip;

cipherSuite('envx key with GPG', () => {
  let root: string;
  let env: typeof process.env;
  const oldStage = 'previous-production-passphrase';
  const oldGlobal = 'previous-files-passphrase';
  const binary = Buffer.from([0, 255, 13, 10, 200, 0, 64]);
  const envrc = () => path.join(root, '.envrc');

  function command(args: string[], cwd = root, nodeArgs: string[] = []) {
    return spawnSync(process.execPath, [...nodeArgs, cli, 'key', ...args], {
      cwd,
      env,
      encoding: 'utf-8',
    });
  }

  function encrypt(file: string, secret: string, bytes: Buffer | string) {
    const payload = path.join(root, 'payload-fixture');
    fs.writeFileSync(payload, bytes, { mode: 0o600 });
    try {
      const result = spawnSync(
        'gpg',
        [
          '--batch',
          '--no-symkey-cache',
          '--pinentry-mode',
          'loopback',
          '--passphrase-fd',
          '0',
          '--symmetric',
          '--output',
          path.join(root, file),
          payload,
        ],
        { input: `${secret}\n`, env }
      );
      expect(result.status).toBe(0);
    } finally {
      fs.unlinkSync(payload);
    }
  }

  function decrypt(file: string, secret: string) {
    return spawnSync(
      'gpg',
      [
        '--batch',
        '--no-symkey-cache',
        '--pinentry-mode',
        'loopback',
        '--passphrase-fd',
        '0',
        '--decrypt',
        path.join(root, file),
      ],
      { input: `${secret}\n`, env }
    );
  }

  async function setConfig() {
    await fs.writeJson(path.join(root, '.envxrc'), {
      files: [{ path: 'cert.p12' }, { path: 'stage.bin', stage: 'production' }],
    });
    await fs.writeFile(
      envrc(),
      `# preserve\nexport OTHER="keep"\nexport PRODUCTION_SECRET="${oldStage}"\nexport FILES_SECRET="${oldGlobal}"\n`
    );
  }

  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'envx-key-'))
    );
    const home = path.join(root, '.gnupg');
    await fs.mkdir(home, { mode: 0o700 });
    env = { ...process.env, GNUPGHOME: home, ENVX_NO_HINTS: '1' };
  });

  afterEach(async () => {
    spawnSync('gpgconf', ['--kill', 'all'], { env });
    await fs.remove(root);
  });

  it('initializes FILES_SECRET additively and keeps .envrc ignored in Git', async () => {
    spawnSync('git', ['init', '-q'], { cwd: root });
    await fs.writeFile(envrc(), '# existing\r\nexport OTHER="keep"\r\n');
    const result = command(['init', '--files']);
    expect(result).toMatchObject({ status: 0, stderr: '' });
    const contents = await fs.readFile(envrc(), 'utf-8');
    expect(contents).toMatch(
      /^# existing\r\nexport OTHER="keep"\r\nexport FILES_SECRET="[a-f0-9]{64}"\r\n$/
    );
    expect(result.stdout).not.toMatch(/[a-f0-9]{64}/);
    expect((await fs.stat(envrc())).mode & 0o777).toBe(0o600);
    expect((await fs.stat(path.join(root, '.gitignore'))).mode & 0o777).toBe(
      0o644
    );
    expect(
      spawnSync('git', ['check-ignore', '-q', '.envrc'], { cwd: root }).status
    ).toBe(0);
    expect(command(['init', '--files']).status).toBe(2);
    expect(await fs.readFile(envrc(), 'utf-8')).toBe(contents);
  });

  it('refuses to initialize when existing global ciphertext needs the old passphrase', async () => {
    await fs.writeJson(path.join(root, '.envxrc'), {
      files: [{ path: 'cert.p12' }],
    });
    encrypt('cert.p12.gpg', oldGlobal, binary);
    expect(command(['init', '--files']).status).toBe(2);
    expect(await fs.pathExists(envrc())).toBe(false);
  });

  it('previews a hyphenated stage without including a nested project', async () => {
    await fs.writeFile(envrc(), 'export STAGING-EU_SECRET="stage-pass"\n');
    await fs.writeFile(
      path.join(root, '.env.staging-eu.gpg'),
      'preview fixture'
    );
    const nested = path.join(root, 'nested');
    await fs.mkdir(nested);
    await fs.writeJson(path.join(nested, '.envxrc'), {});
    await fs.writeFile(
      path.join(nested, '.env.staging-eu.gpg'),
      'nested fixture'
    );

    const preview = command(['rotate', '-e', 'staging-eu', '--dry-run']);
    expect(preview.status).toBe(0);
    expect(preview.stdout).toContain('STAGING-EU_SECRET (1 encrypted files)');
    expect(preview.stdout).not.toContain('nested');
    expect(preview.stdout).not.toContain('stage-pass');
  });

  it('rotates selected stage and binary files from a subdirectory, then global files', async () => {
    await setConfig();
    await fs.mkdir(path.join(root, 'src'));
    encrypt('.env.production.gpg', oldStage, 'A=production\n');
    encrypt('stage.bin.gpg', oldStage, binary);
    encrypt('cert.p12.gpg', oldGlobal, binary);
    const original = await fs.readFile(envrc(), 'utf-8');
    const global = await fs.readFile(path.join(root, 'cert.p12.gpg'));
    const dryRun = command(
      ['rotate', '--all', '--dry-run'],
      path.join(root, 'src')
    );
    expect(dryRun.status).toBe(0);
    expect(dryRun.stdout).toContain('cert.p12.gpg');
    expect(dryRun.stdout).not.toContain(oldGlobal);
    expect(await fs.readFile(envrc(), 'utf-8')).toBe(original);

    const stageRun = command(
      ['rotate', '-e', 'production', '--yes'],
      path.join(root, 'src')
    );
    expect(stageRun).toMatchObject({ status: 0, stderr: '' });
    const current = await fs.readFile(envrc(), 'utf-8');
    const newStage = /PRODUCTION_SECRET="([a-f0-9]+)"/.exec(current)![1];
    expect(current).toContain('# preserve\nexport OTHER="keep"');
    expect(current).toContain(oldGlobal);
    expect(await fs.readFile(path.join(root, 'cert.p12.gpg'))).toEqual(global);
    expect(decrypt('stage.bin.gpg', oldStage).status).not.toBe(0);
    expect(decrypt('stage.bin.gpg', newStage).stdout).toEqual(binary);
    expect(decrypt('.env.production.gpg', newStage).stdout.toString()).toBe(
      'A=production\n'
    );

    expect(command(['rotate', '--files', '--yes'])).toMatchObject({
      status: 0,
      stderr: '',
    });
    const updated = await fs.readFile(envrc(), 'utf-8');
    const newGlobal = /FILES_SECRET="([a-f0-9]+)"/.exec(updated)![1];
    expect(updated).toContain(newStage);
    expect(decrypt('cert.p12.gpg', newGlobal).stdout).toEqual(binary);
    expect(decrypt('cert.p12.gpg', oldGlobal).status).not.toBe(0);
    expect(await fs.pathExists(path.join(root, 'cert.p12'))).toBe(false);
    const run = spawnSync(
      process.execPath,
      [
        cli,
        'run',
        '-e',
        'production',
        '--',
        process.execPath,
        '-e',
        'process.exit(process.env.A === "production" ? 0 : 1)',
      ],
      { cwd: path.join(root, 'src'), env }
    );
    expect(run.status).toBe(0);
  });

  it('leaves every destination unchanged if any old passphrase fails', async () => {
    await setConfig();
    encrypt('cert.p12.gpg', oldGlobal, binary);
    encrypt('.env.production.gpg', 'wrong', 'A=production');
    const destinations = ['.envrc', 'cert.p12.gpg', '.env.production.gpg'];
    const snapshots = await Promise.all(
      destinations.map(file => fs.readFile(path.join(root, file)))
    );
    const result = command(['rotate', '--all', '--yes']);
    expect(result.status).toBe(4);
    expect(result.stdout + result.stderr).toContain(
      'PRODUCTION_SECRET / .env.production.gpg: Could not decrypt'
    );
    for (const [index, file] of destinations.entries()) {
      expect(await fs.readFile(path.join(root, file))).toEqual(
        snapshots[index]
      );
    }
    expect(await fs.pathExists(path.join(root, '.envx-key-rotation'))).toBe(
      false
    );
  });

  it('rolls back ciphertext after process death during replacement', async () => {
    await setConfig();
    encrypt('cert.p12.gpg', oldGlobal, binary);
    encrypt('.env.production.gpg', oldStage, 'A=production');
    const before = await fs.readFile(path.join(root, 'cert.p12.gpg'));
    const config = await fs.readFile(envrc());
    const preload = path.join(root, 'interrupt.cjs');
    await fs.writeFile(
      preload,
      `
      const fs = require(${JSON.stringify(require.resolve('fs-extra'))});
      const rename = fs.rename;
      fs.rename = async (from, to) => {
        await rename(from, to);
        if (from.endsWith('0.new')) process.kill(process.pid, 'SIGKILL');
      };
    `
    );
    const result = command(['rotate', '--all', '--yes'], root, [
      '--require',
      preload,
    ]);
    expect(result.signal).toBe('SIGKILL');
    expect(await fs.readFile(path.join(root, 'cert.p12.gpg'))).not.toEqual(
      before
    );
    expect(command(['recover'])).toMatchObject({ status: 0, stderr: '' });
    expect(await fs.readFile(path.join(root, 'cert.p12.gpg'))).toEqual(before);
    expect(await fs.readFile(envrc())).toEqual(config);
    expect(decrypt('cert.p12.gpg', oldGlobal).stdout).toEqual(binary);
    expect(await fs.pathExists(path.join(root, '.envx-key-rotation'))).toBe(
      false
    );
  });

  it('accepts trailing whitespace on .envrc exports and validates scopes, flags, and git tracking', async () => {
    await fs.writeFile(envrc(), `export PRODUCTION_SECRET="${oldStage}"   \n`);
    encrypt('.env.production.gpg', oldStage, 'A=1\n');

    // Trailing whitespace in .envrc should work
    const preview = command(['rotate', '-e', 'production', '--dry-run']);
    expect(preview.status).toBe(0);
    expect(preview.stdout).toContain('PRODUCTION_SECRET (1 encrypted files)');

    // Missing or conflicting scope flags
    expect(command(['rotate']).status).toBe(2);
    expect(command(['rotate', '--all', '--files']).status).toBe(2);

    // Invalid environment name rejected up front
    const badEnv = command(['rotate', '-e', 'bad.name', '--dry-run']);
    expect(badEnv.status).toBe(2);
    expect(badEnv.stdout + badEnv.stderr).toContain('Invalid environment name');

    // Non-interactive requires --yes
    const noYes = command(['rotate', '-e', 'production']);
    expect(noYes.status).toBe(2);
    expect(noYes.stdout + noYes.stderr).toContain('--yes');

    // Stage named `files` collides with --files
    await fs.writeFile(path.join(root, '.env.files.gpg'), 'fixture');
    const collision = command(['rotate', '--files', '--dry-run']);
    expect(collision.status).toBe(2);
    expect(collision.stdout + collision.stderr).toContain(
      'stage named files shares FILES_SECRET'
    );
    await fs.remove(path.join(root, '.env.files.gpg'));

    // Git-tracked .envrc is refused
    spawnSync('git', ['init', '-q'], { cwd: root });
    spawnSync('git', ['add', '-f', '.envrc'], { cwd: root });
    const tracked = command(['rotate', '-e', 'production', '--yes']);
    expect(tracked.status).toBe(2);
    expect(tracked.stdout + tracked.stderr).toContain(
      'Remove .envrc from the Git index'
    );
  });

  it('handles recover when clean, blocks active owner without --force, and allows --force override', async () => {
    const clean = command(['recover']);
    expect(clean.status).toBe(0);
    expect(clean.stdout).toContain('No interrupted key operation found');

    const stateDir = path.join(root, '.envx-key-rotation');
    await fs.mkdir(stateDir, { mode: 0o700 });
    await fs.writeFile(path.join(stateDir, 'owner'), String(process.pid), {
      mode: 0o600,
    });

    const blocked = command(['recover']);
    expect(blocked.status).toBe(3);
    expect(blocked.stdout + blocked.stderr).toContain('--force');

    const forced = command(['recover', '--force']);
    expect(forced.status).toBe(0);
    expect(await fs.pathExists(stateDir)).toBe(false);
  });
});
