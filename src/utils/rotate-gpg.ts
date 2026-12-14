import { spawn, StdioOptions } from 'child_process';
import { createHash } from 'crypto';
import { pipeline, Transform, Writable } from 'stream';
import { promisify } from 'util';

const transfer = promisify(pipeline);
const MAX_STDERR_CHARS = 2048;

function gpg(args: string[], passphrase: string, encrypt = false) {
  const stdio: StdioOptions = encrypt
    ? ['pipe', 'ignore', 'pipe', 'pipe']
    : ['pipe', 'pipe', 'pipe'];
  const child = spawn(
    'gpg',
    [
      '--batch',
      '--yes',
      '--quiet',
      '--pinentry-mode',
      'loopback',
      '--no-symkey-cache',
      '--passphrase-fd',
      encrypt ? '3' : '0',
      ...args,
    ],
    { stdio }
  );
  let stderr = '';
  child.stderr?.on('data', chunk => {
    if (stderr.length < MAX_STDERR_CHARS) {
      stderr += chunk.toString('utf-8');
    }
  });
  const completion = new Promise<boolean>(resolve => {
    child.once('error', () => resolve(false));
    child.once('close', code => resolve(code === 0));
  });
  const passphrasePipe = encrypt ? (child.stdio[3] as Writable) : child.stdin!;
  passphrasePipe.on('error', () => undefined);
  passphrasePipe.end(`${passphrase}\n`);
  return {
    child,
    completion,
    stderr: () => stderr.trim().split(/\r?\n/).filter(Boolean).join(' | '),
  };
}

/** Stream the bytes between GPG processes and verify the staged result. */
export async function reencrypt(
  original: string,
  staged: string,
  oldPassphrase: string,
  newPassphrase: string
): Promise<void> {
  const input = gpg(['--decrypt', '--', original], oldPassphrase);
  const output = gpg(['--symmetric', '--output', staged], newPassphrase, true);
  const originalHash = createHash('sha256');
  const hashBytes = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      originalHash.update(chunk);
      callback(null, chunk);
    },
  });
  const copied = transfer(
    input.child.stdout!,
    hashBytes,
    output.child.stdin!
  ).then(
    () => true,
    () => {
      input.child.kill();
      output.child.kill();
      return false;
    }
  );
  const [transferred, decrypted, encrypted] = await Promise.all([
    copied,
    input.completion,
    output.completion,
  ]);
  if (!transferred || !decrypted || !encrypted) {
    const details = [
      !decrypted ? input.stderr() : '',
      !encrypted ? output.stderr() : '',
    ]
      .filter(Boolean)
      .join('; ');
    const suffix = details ? ` (${details})` : '';
    throw new Error(
      `Could not decrypt with the current passphrase or stage new ciphertext.${suffix}`
    );
  }

  const check = gpg(['--decrypt', '--', staged], newPassphrase);
  const stagedHash = createHash('sha256');
  const consumed = transfer(
    check.child.stdout!,
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        stagedHash.update(chunk);
        callback();
      },
    })
  ).then(
    () => true,
    () => {
      check.child.kill();
      return false;
    }
  );
  const [readBack, verified] = await Promise.all([consumed, check.completion]);
  if (
    !readBack ||
    !verified ||
    stagedHash.digest('hex') !== originalHash.digest('hex')
  ) {
    const detail = check.stderr();
    const suffix = detail ? ` (${detail})` : '';
    throw new Error(
      `New ciphertext failed byte-for-byte verification.${suffix}`
    );
  }
}
