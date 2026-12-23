import { afterEach, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const installSh = join(process.cwd(), 'install.sh');
const assets = ['drop-darwin-arm64', 'drop-linux-arm64', 'drop-linux-x64'];

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function fakeBinary(asset: string): string {
  return `#!/bin/sh\nprintf '1.1.0\\n'\n# ${asset}\n`;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

interface StubOptions {
  os: string;
  arch: string;
  translated?: string;
  corruptChecksum?: boolean;
  brokenBinary?: boolean;
  withoutChecksumTools?: boolean;
  installDir?: string;
  version?: string;
  downloadBase?: string;
}

async function writeExecutable(path: string, body: string): Promise<void> {
  await writeFile(path, body);
  await chmod(path, 0o755);
}

async function findTool(name: string): Promise<string> {
  for (const dir of ['/usr/bin', '/bin']) {
    const candidate = join(dir, name);
    try {
      await stat(candidate);
      return candidate;
    }
    catch {
      continue;
    }
  }
  throw new Error(`tool not found: ${name}`);
}

async function runInstall(options: StubOptions) {
  const root = await mkdtemp(join(tmpdir(), 'drop-install-test-'));
  roots.push(root);
  const stubBin = join(root, 'stub-bin');
  const farmBin = join(root, 'farm-bin');
  const fixtures = join(root, 'fixtures');
  const installDir = options.installDir ?? join(root, 'bin');
  for (const dir of [stubBin, fixtures]) {
    await mkdir(dir, { recursive: true });
  }
  const bodies = new Map(
    assets.map((asset) => [asset, options.brokenBinary ? '#!/bin/sh\nexit 1\n' : fakeBinary(asset)]),
  );
  for (const asset of assets) {
    await writeFile(join(fixtures, asset), bodies.get(asset) ?? '');
  }
  const checksums = assets
    .map((asset) => {
      const expected = options.corruptChecksum && asset === 'drop-linux-x64' ? '0'.repeat(64) : sha256(bodies.get(asset) ?? '');
      return `${expected}  ${asset}`;
    })
    .join('\n');
  await writeFile(join(fixtures, 'checksums.txt'), `${checksums}\n`);
  await writeExecutable(
    join(stubBin, 'uname'),
    '#!/bin/sh\n'
    + 'if [ "$1" = "-s" ]; then printf \'%s\\n\' "$STUB_UNAME_S"; exit 0; fi\n'
    + 'if [ "$1" = "-m" ]; then printf \'%s\\n\' "$STUB_UNAME_M"; exit 0; fi\n',
  );
  await writeExecutable(join(stubBin, 'sysctl'), '#!/bin/sh\nprintf \'%s\\n\' "$STUB_TRANSLATED"\n');
  await writeExecutable(
    join(stubBin, 'curl'),
    '#!/bin/sh\n'
    + 'out=""; url=""\n'
    + 'while [ $# -gt 0 ]; do\n'
    + '  case "$1" in\n'
    + '    -o) out="$2"; shift 2 ;;\n'
    + '    -*) shift ;;\n'
    + '    *) url="$1"; shift ;;\n'
    + '  esac\n'
    + 'done\n'
    + 'printf \'%s\\n\' "$url" >> "$STUB_CURL_LOG"\n'
    + 'name="${url##*/}"\n'
    + 'if [ -f "$STUB_FIXTURES/$name" ]; then cp "$STUB_FIXTURES/$name" "$out"; exit 0; fi\n'
    + 'exit 22\n',
  );
  const curlLog = join(root, 'curl.log');
  let path = `${stubBin}:${process.env.PATH ?? ''}`;
  if (options.withoutChecksumTools) {
    await mkdir(farmBin, { recursive: true });
    for (const tool of ['chmod', 'cp', 'cut', 'grep', 'mkdir', 'mktemp', 'mv', 'rm']) {
      await symlink(await findTool(tool), join(farmBin, tool));
    }
    path = `${stubBin}:${farmBin}`;
  }
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.DROP_VERSION;
  delete env.DROP_DOWNLOAD_BASE;
  if (options.version) {
    env.DROP_VERSION = options.version;
  }
  if (options.downloadBase) {
    env.DROP_DOWNLOAD_BASE = options.downloadBase;
  }
  const proc = Bun.spawn(['/bin/sh', installSh], {
    env: {
      ...env,
      PATH: path,
      DROP_INSTALL_DIR: installDir,
      STUB_UNAME_S: options.os,
      STUB_UNAME_M: options.arch,
      STUB_TRANSLATED: options.translated ?? '0',
      STUB_FIXTURES: fixtures,
      STUB_CURL_LOG: curlLog,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  let requested = '';
  try {
    requested = await readFile(curlLog, 'utf8');
  }
  catch {
    requested = '';
  }
  return { root, installDir, stdout, stderr, exitCode, requested };
}

async function installedBody(installDir: string): Promise<string> {
  return readFile(join(installDir, 'drop'), 'utf8');
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  }
  catch {
    return false;
  }
}

describe('install.sh platform mapping', () => {
  it('installs drop-linux-x64 on Linux x86_64 from the latest release', async () => {
    const run = await runInstall({ os: 'Linux', arch: 'x86_64' });
    expect(run.exitCode).toBe(0);
    expect(run.requested).toContain('/releases/latest/download/drop-linux-x64');
    expect(run.requested).toContain('/releases/latest/download/checksums.txt');
    expect(await installedBody(run.installDir)).toBe(fakeBinary('drop-linux-x64'));
    expect(run.stdout).toContain('Installed drop 1.1.0');
    const mode = (await stat(join(run.installDir, 'drop'))).mode;
    expect(mode & 0o111).toBeGreaterThan(0);
  });

  it('installs drop-linux-arm64 on Linux aarch64', async () => {
    const run = await runInstall({ os: 'Linux', arch: 'aarch64' });
    expect(run.exitCode).toBe(0);
    expect(run.requested).toContain('drop-linux-arm64');
    expect(await installedBody(run.installDir)).toBe(fakeBinary('drop-linux-arm64'));
  });

  it('installs drop-darwin-arm64 on macOS arm64', async () => {
    const run = await runInstall({ os: 'Darwin', arch: 'arm64' });
    expect(run.exitCode).toBe(0);
    expect(run.requested).toContain('drop-darwin-arm64');
    expect(await installedBody(run.installDir)).toBe(fakeBinary('drop-darwin-arm64'));
  });

  it('installs the arm64 build under Rosetta (Darwin x86_64 translated)', async () => {
    const run = await runInstall({ os: 'Darwin', arch: 'x86_64', translated: '1' });
    expect(run.exitCode).toBe(0);
    expect(run.requested).toContain('drop-darwin-arm64');
    expect(await installedBody(run.installDir)).toBe(fakeBinary('drop-darwin-arm64'));
  });

  it('pins DROP_VERSION and honors DROP_DOWNLOAD_BASE', async () => {
    const pinned = await runInstall({ os: 'Linux', arch: 'x86_64', version: 'v1.1.0-blood.10' });
    expect(pinned.exitCode).toBe(0);
    expect(pinned.requested).toContain('/releases/download/v1.1.0-blood.10/drop-linux-x64');
    const based = await runInstall({
      os: 'Linux',
      arch: 'x86_64',
      downloadBase: 'http://fixture.invalid/releases',
    });
    expect(based.exitCode).toBe(0);
    expect(based.requested).toContain('http://fixture.invalid/releases/drop-linux-x64');
  });
});

describe('install.sh unsupported platforms fail without installing', () => {
  it('rejects Intel Macs (Darwin x86_64, not translated) before any download', async () => {
    const run = await runInstall({ os: 'Darwin', arch: 'x86_64', translated: '0' });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toMatch(/Intel/);
    expect(run.stderr).toMatch(/not supported/);
    expect(run.requested).toBe('');
    expect(await exists(join(run.installDir, 'drop'))).toBe(false);
  });

  it('rejects Windows before any download', async () => {
    const run = await runInstall({ os: 'MINGW64_NT-10.0', arch: 'x86_64' });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain('Windows');
    expect(run.stderr).toMatch(/not supported/);
    expect(run.stderr).not.toContain('npm');
    expect(run.requested).toBe('');
    expect(await exists(join(run.installDir, 'drop'))).toBe(false);
  });

  it('rejects unknown operating systems before any download', async () => {
    const run = await runInstall({ os: 'FreeBSD', arch: 'x86_64' });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain('unsupported OS FreeBSD');
    expect(run.requested).toBe('');
    expect(await exists(join(run.installDir, 'drop'))).toBe(false);
  });

  it('rejects unknown architectures before any download', async () => {
    const run = await runInstall({ os: 'Linux', arch: 'riscv64' });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain('unsupported CPU riscv64');
    expect(run.requested).toBe('');
    expect(await exists(join(run.installDir, 'drop'))).toBe(false);
  });
});

describe('install.sh verification and install failures', () => {
  it('fails on checksum mismatch and installs nothing', async () => {
    const run = await runInstall({ os: 'Linux', arch: 'x86_64', corruptChecksum: true });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain('checksum mismatch');
    expect(await exists(join(run.installDir, 'drop'))).toBe(false);
  });

  it('fails clearly when neither sha256sum nor shasum is available', async () => {
    const run = await runInstall({ os: 'Linux', arch: 'x86_64', withoutChecksumTools: true });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain('sha256sum');
    expect(run.stderr).toContain('shasum');
    expect(run.requested).toBe('');
    expect(await exists(join(run.installDir, 'drop'))).toBe(false);
  });

  it('fails with DROP_INSTALL_DIR guidance when the install dir cannot be created or entered', async () => {
    const root = await mkdtemp(join(tmpdir(), 'drop-install-blocked-'));
    roots.push(root);
    const blocker = join(root, 'blocker');
    await writeFile(blocker, 'not a directory\n');
    const blocked = await runInstall({
      os: 'Linux',
      arch: 'x86_64',
      installDir: join(blocker, 'bin'),
    });
    expect(blocked.exitCode).not.toBe(0);
    expect(blocked.stderr).toContain('DROP_INSTALL_DIR');
    expect(blocked.requested).toBe('');
    expect(await exists(join(blocker, 'bin', 'drop'))).toBe(false);

    const noExec = join(root, 'no-exec');
    await mkdir(noExec);
    await chmod(noExec, 0o600);
    try {
      const run = await runInstall({ os: 'Linux', arch: 'x86_64', installDir: noExec });
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr).toContain('DROP_INSTALL_DIR');
      expect(run.requested).toBe('');
    }
    finally {
      await chmod(noExec, 0o700);
    }
  });

  it('keeps the previous binary when the new binary does not run', async () => {
    const root = await mkdtemp(join(tmpdir(), 'drop-install-broken-'));
    roots.push(root);
    const installDir = join(root, 'bin');
    await mkdir(installDir, { recursive: true });
    await writeFile(join(installDir, 'drop'), 'previous drop\n');
    const run = await runInstall({ os: 'Linux', arch: 'x86_64', brokenBinary: true, installDir });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain('does not run');
    expect(await readFile(join(installDir, 'drop'), 'utf8')).toBe('previous drop\n');
    expect(await readdir(installDir)).toEqual(['drop']);
  });

  it('rejects a directory at the install destination before downloading', async () => {
    const root = await mkdtemp(join(tmpdir(), 'drop-install-destdir-'));
    roots.push(root);
    const installDir = join(root, 'bin');
    await mkdir(join(installDir, 'drop'), { recursive: true });
    const run = await runInstall({ os: 'Linux', arch: 'x86_64', installDir });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain('is a directory');
    expect(run.requested).toBe('');
    expect(await readdir(installDir)).toEqual(['drop']);
    expect(await readdir(join(installDir, 'drop'))).toEqual([]);
  });
});
