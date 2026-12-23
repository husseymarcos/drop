import { afterEach, describe, expect, it } from 'bun:test';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isSourceCheckout,
  parseChecksum,
  resolveAsset,
  resolveDownloadBase,
  runPostinstall,
  selectReleaseTag,
} from '../../scripts/postinstall.mjs';

const assets = ['drop-darwin-arm64', 'drop-linux-arm64', 'drop-linux-x64'];

const roots: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.close(() => resolve());
  })));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function fakeBinary(asset: string): string {
  return `#!/bin/sh\nprintf '1.1.0\\n'\n# ${asset}\n`;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function checksumsFor(bodies: Map<string, string>, corrupt?: string, omit?: string): string {
  return `${assets
    .filter((asset) => asset !== omit)
    .map((asset) => {
      const expected = corrupt === asset ? '0'.repeat(64) : sha256(bodies.get(asset) ?? '');
      return `${expected}  ${asset}`;
    })
    .join('\n')}\n`;
}

interface FixtureServer {
  base: string;
  requests: string[];
}

async function startFixtureServer(options: {
  corrupt?: string;
  omitChecksum?: string;
  brokenBinary?: boolean;
  missingAsset?: string;
} = {}): Promise<FixtureServer> {
  const bodies = new Map(
    assets.map((asset) => [asset, options.brokenBinary ? '#!/bin/sh\nexit 1\n' : fakeBinary(asset)]),
  );
  const checksums = checksumsFor(bodies, options.corrupt, options.omitChecksum);
  const requests: string[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = req.url ?? '';
    requests.push(path);
    const name = path.split('/').pop() ?? '';
    if (name === 'checksums.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(checksums);
      return;
    }
    if (name === options.missingAsset || !bodies.has(name)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(bodies.get(name) ?? '');
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('fixture server has no port');
  }
  return { base: `http://127.0.0.1:${address.port}`, requests };
}

async function targetDir(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'drop-postinstall-test-'));
  roots.push(root);
  return join(root, 'vendor');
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

describe('resolveAsset platform mapping', () => {
  it('maps macOS arm64 to drop-darwin-arm64', () => {
    expect(resolveAsset({ platform: 'darwin', arch: 'arm64' })).toBe('drop-darwin-arm64');
  });

  it('maps macOS x64 under Rosetta to drop-darwin-arm64', () => {
    expect(resolveAsset({ platform: 'darwin', arch: 'x64', translated: true }))
      .toBe('drop-darwin-arm64');
  });

  it('rejects Intel Macs before any download', () => {
    expect(() => resolveAsset({ platform: 'darwin', arch: 'x64', translated: false }))
      .toThrow(/Intel Macs.*not supported/);
  });

  it('maps Linux x64 and arm64 to their assets', () => {
    expect(resolveAsset({ platform: 'linux', arch: 'x64' })).toBe('drop-linux-x64');
    expect(resolveAsset({ platform: 'linux', arch: 'arm64' })).toBe('drop-linux-arm64');
  });

  it('rejects Windows with the install.sh message', () => {
    expect(() => resolveAsset({ platform: 'win32', arch: 'x64' }))
      .toThrow(/Windows is not supported: there is no Blood build of drop for Windows/);
  });

  it('rejects unknown operating systems and architectures', () => {
    expect(() => resolveAsset({ platform: 'freebsd', arch: 'x64' }))
      .toThrow(/unsupported OS freebsd/);
    expect(() => resolveAsset({ platform: 'linux', arch: 'riscv64' }))
      .toThrow(/unsupported CPU riscv64/);
    expect(() => resolveAsset({ platform: 'darwin', arch: 'arm' }))
      .toThrow(/unsupported CPU arm/);
  });
});

describe('selectReleaseTag', () => {
  it('picks the newest release for the package version, blood prerelease included', () => {
    const releases = [{ tag_name: 'v1.1.0-blood.10' }, { tag_name: 'v1.1.0' }];
    expect(selectReleaseTag(releases, '1.1.0')).toBe('v1.1.0-blood.10');
  });

  it('falls back to the stable tag when no blood prerelease exists', () => {
    expect(selectReleaseTag([{ tag_name: 'v1.2.0' }], '1.2.0')).toBe('v1.2.0');
  });

  it('ignores releases for other versions and non-blood suffixes', () => {
    expect(selectReleaseTag([{ tag_name: 'v1.1.0-blood.10' }], '1.2.0')).toBeNull();
    expect(selectReleaseTag([{ tag_name: 'v1.1.0-rc.1' }], '1.1.0')).toBeNull();
    expect(selectReleaseTag([], '1.1.0')).toBeNull();
  });
});

describe('resolveDownloadBase', () => {
  it('honors DROP_DOWNLOAD_BASE verbatim, trimmed of a trailing slash', () => {
    expect(resolveDownloadBase({
      downloadBase: 'http://fixture.invalid/releases/',
      version: 'v9.9.9',
      packageVersion: '1.1.0',
      latestTag: 'v1.1.0-blood.10',
    })).toBe('http://fixture.invalid/releases');
  });

  it('pins DROP_VERSION to its release download path', () => {
    expect(resolveDownloadBase({
      version: 'v1.1.0-blood.10',
      packageVersion: '1.1.0',
      latestTag: null,
    })).toBe('https://github.com/husseymarcos/drop/releases/download/v1.1.0-blood.10');
  });

  it('resolves latest and the default to the newest blood tag for the package version', () => {
    const expected = 'https://github.com/husseymarcos/drop/releases/download/v1.1.0-blood.10';
    expect(resolveDownloadBase({
      version: 'latest',
      packageVersion: '1.1.0',
      latestTag: 'v1.1.0-blood.10',
    })).toBe(expected);
    expect(resolveDownloadBase({
      packageVersion: '1.1.0',
      latestTag: 'v1.1.0-blood.10',
    })).toBe(expected);
  });

  it('fails with DROP_VERSION guidance when no release matches', () => {
    expect(() => resolveDownloadBase({ packageVersion: '1.1.0', latestTag: null }))
      .toThrow(/no Blood release found for drop 1\.1\.0/);
    expect(() => resolveDownloadBase({ packageVersion: '1.1.0', latestTag: null }))
      .toThrow(/DROP_VERSION/);
  });
});

describe('parseChecksum', () => {
  it('finds the listed hash for an asset', () => {
    const bodies = new Map(assets.map((asset) => [asset, fakeBinary(asset)]));
    expect(parseChecksum(checksumsFor(bodies), 'drop-linux-x64'))
      .toBe(sha256(fakeBinary('drop-linux-x64')));
  });

  it('fails when no checksum is listed for the asset', () => {
    expect(() => parseChecksum('abc  drop-darwin-arm64\n', 'drop-linux-x64'))
      .toThrow(/no checksum listed for drop-linux-x64/);
  });
});

describe('isSourceCheckout', () => {
  async function stagedRoot(markers: string[]): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'drop-source-checkout-test-'));
    roots.push(root);
    for (const marker of markers) {
      if (marker === '.git') {
        await writeFile(join(root, marker), 'gitdir: elsewhere\n');
      }
      else {
        await mkdir(join(root, marker), { recursive: true });
      }
    }
    return root;
  }

  it('is false for the packed package shape (bin/ and scripts/ only)', async () => {
    expect(isSourceCheckout(await stagedRoot(['bin', 'scripts']))).toBe(false);
  });

  it('is true when blood/ or .git is present', async () => {
    expect(isSourceCheckout(await stagedRoot(['blood']))).toBe(true);
    expect(isSourceCheckout(await stagedRoot(['bin', '.git']))).toBe(true);
  });
});

describe('runPostinstall against a local fixture server', () => {
  it('downloads, verifies, and installs the linux-x64 asset', async () => {
    const fixture = await startFixtureServer();
    const dir = await targetDir();
    const result = await runPostinstall({
      platform: 'linux',
      arch: 'x64',
      packageVersion: '1.1.0',
      downloadBase: fixture.base,
      targetDir: dir, log: () => {},
    });
    expect(result.asset).toBe('drop-linux-x64');
    expect(result.printedVersion).toBe('1.1.0');
    expect(fixture.requests).toEqual(['/drop-linux-x64', '/checksums.txt']);
    const binaryPath = join(dir, 'drop');
    expect(await readFile(binaryPath, 'utf8')).toBe(fakeBinary('drop-linux-x64'));
    expect((await stat(binaryPath)).mode & 0o111).toBeGreaterThan(0);
  });

  it('downloads the darwin-arm64 asset for a stubbed darwin arm64 host', async () => {
    const fixture = await startFixtureServer();
    const dir = await targetDir();
    const result = await runPostinstall({
      platform: 'darwin',
      arch: 'arm64',
      packageVersion: '1.1.0',
      downloadBase: fixture.base,
      targetDir: dir, log: () => {},
    });
    expect(result.asset).toBe('drop-darwin-arm64');
    expect(await readFile(join(dir, 'drop'), 'utf8')).toBe(fakeBinary('drop-darwin-arm64'));
  });

  it('fails on checksum mismatch and installs nothing', async () => {
    const fixture = await startFixtureServer({ corrupt: 'drop-linux-x64' });
    const dir = await targetDir();
    await expect(runPostinstall({
      platform: 'linux',
      arch: 'x64',
      packageVersion: '1.1.0',
      downloadBase: fixture.base,
      targetDir: dir, log: () => {},
    })).rejects.toThrow(/checksum mismatch for drop-linux-x64/);
    expect(await exists(join(dir, 'drop'))).toBe(false);
  });

  it('fails when checksums.txt lists no hash for the asset', async () => {
    const fixture = await startFixtureServer({ omitChecksum: 'drop-linux-x64' });
    const dir = await targetDir();
    await expect(runPostinstall({
      platform: 'linux',
      arch: 'x64',
      packageVersion: '1.1.0',
      downloadBase: fixture.base,
      targetDir: dir, log: () => {},
    })).rejects.toThrow(/no checksum listed for drop-linux-x64/);
    expect(await exists(join(dir, 'drop'))).toBe(false);
  });

  it('fails clearly when the asset cannot be downloaded', async () => {
    const fixture = await startFixtureServer({ missingAsset: 'drop-linux-x64' });
    const dir = await targetDir();
    await expect(runPostinstall({
      platform: 'linux',
      arch: 'x64',
      packageVersion: '1.1.0',
      downloadBase: fixture.base,
      targetDir: dir, log: () => {},
    })).rejects.toThrow(/could not download/);
    expect(await exists(join(dir, 'drop'))).toBe(false);
  });

  it('keeps the previous binary when the new binary does not run', async () => {
    const fixture = await startFixtureServer({ brokenBinary: true });
    const dir = await targetDir();
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'drop'), 'previous drop\n');
    await expect(runPostinstall({
      platform: 'linux',
      arch: 'x64',
      packageVersion: '1.1.0',
      downloadBase: fixture.base,
      targetDir: dir, log: () => {},
    })).rejects.toThrow(/does not run on this machine/);
    expect(await readFile(join(dir, 'drop'), 'utf8')).toBe('previous drop\n');
  });

  it('rejects unsupported platforms without downloading', async () => {
    const fixture = await startFixtureServer();
    const dir = await targetDir();
    await expect(runPostinstall({
      platform: 'win32',
      arch: 'x64',
      packageVersion: '1.1.0',
      downloadBase: fixture.base,
      targetDir: dir, log: () => {},
    })).rejects.toThrow(/Windows is not supported/);
    await expect(runPostinstall({
      platform: 'darwin',
      arch: 'x64',
      translated: false,
      packageVersion: '1.1.0',
      downloadBase: fixture.base,
      targetDir: dir, log: () => {},
    })).rejects.toThrow(/Intel Macs.*not supported/);
    expect(fixture.requests).toEqual([]);
    expect(await exists(join(dir, 'drop'))).toBe(false);
  });
});

describe('runPostinstall release resolution', () => {
  function fakeDownload(captured: string[]) {
    const bodies = new Map(assets.map((asset) => [asset, fakeBinary(asset)]));
    return async (url: string): Promise<Buffer> => {
      captured.push(url);
      if (url.endsWith('/checksums.txt')) {
        return Buffer.from(checksumsFor(bodies));
      }
      const name = url.split('/').pop() ?? '';
      const body = bodies.get(name);
      if (body === undefined) {
        throw new Error(`unexpected url ${url}`);
      }
      return Buffer.from(body);
    };
  }

  it('resolves the newest blood tag for the package version by default', async () => {
    const captured: string[] = [];
    let releaseCalls = 0;
    const dir = await targetDir();
    const result = await runPostinstall({
      platform: 'linux',
      arch: 'x64',
      packageVersion: '1.1.0',
      targetDir: dir, log: () => {},
      download: fakeDownload(captured),
      fetchReleases: async () => {
        releaseCalls += 1;
        return [{ tag_name: 'v1.1.0-blood.10' }, { tag_name: 'v1.1.0' }];
      },
    });
    expect(result.asset).toBe('drop-linux-x64');
    expect(releaseCalls).toBe(1);
    expect(captured).toEqual([
      'https://github.com/husseymarcos/drop/releases/download/v1.1.0-blood.10/drop-linux-x64',
      'https://github.com/husseymarcos/drop/releases/download/v1.1.0-blood.10/checksums.txt',
    ]);
  });

  it('pins DROP_VERSION without consulting the releases API', async () => {
    const captured: string[] = [];
    let releaseCalls = 0;
    const dir = await targetDir();
    await runPostinstall({
      platform: 'linux',
      arch: 'arm64',
      packageVersion: '1.1.0',
      version: 'v1.1.0-blood.9',
      targetDir: dir, log: () => {},
      download: fakeDownload(captured),
      fetchReleases: async () => {
        releaseCalls += 1;
        return [];
      },
    });
    expect(releaseCalls).toBe(0);
    expect(captured[0]).toBe(
      'https://github.com/husseymarcos/drop/releases/download/v1.1.0-blood.9/drop-linux-arm64',
    );
  });

  it('fails with DROP_VERSION guidance when no release matches the package version', async () => {
    const dir = await targetDir();
    await expect(runPostinstall({
      platform: 'linux',
      arch: 'x64',
      packageVersion: '9.9.9',
      targetDir: dir, log: () => {},
      download: fakeDownload([]),
      fetchReleases: async () => [{ tag_name: 'v1.1.0-blood.10' }],
    })).rejects.toThrow(/no Blood release found for drop 9\.9\.9/);
    expect(await exists(join(dir, 'drop'))).toBe(false);
  });
});

interface LauncherRun {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

async function runLauncher(launcherPath: string, args: string[]): Promise<LauncherRun> {
  const child = spawn(process.execPath, [launcherPath, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
  const exitCode = await new Promise<number | null>((resolve) => {
    child.on('close', (code) => resolve(code));
  });
  return {
    stdout: Buffer.concat(stdout).toString('utf8'),
    stderr: Buffer.concat(stderr).toString('utf8'),
    exitCode,
  };
}

describe('bin/drop.mjs launcher', () => {
  async function stagePackage(withBinary: boolean): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'drop-launcher-test-'));
    roots.push(root);
    const binDir = join(root, 'bin');
    const vendorDir = join(root, 'vendor');
    await mkdir(binDir, { recursive: true });
    const source = await readFile(join(process.cwd(), 'bin', 'drop.mjs'), 'utf8');
    await writeFile(join(binDir, 'drop.mjs'), source);
    if (withBinary) {
      await mkdir(vendorDir, { recursive: true });
      const binary = join(vendorDir, 'drop');
      await writeFile(
        binary,
        '#!/bin/sh\n'
        + 'if [ "$1" = "boom" ]; then printf \'failing\\n\' >&2; exit 7; fi\n'
        + 'printf \'drop-stub %s\\n\' "$*"\n',
      );
      await chmod(binary, 0o755);
    }
    return join(binDir, 'drop.mjs');
  }

  it('executes the vendored binary and forwards its output', async () => {
    const launcher = await stagePackage(true);
    const run = await runLauncher(launcher, ['--version']);
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('drop-stub --version');
  });

  it('forwards the binary exit code', async () => {
    const launcher = await stagePackage(true);
    const run = await runLauncher(launcher, ['boom']);
    expect(run.exitCode).toBe(7);
    expect(run.stderr).toContain('failing');
  });

  it('fails clearly when the vendored binary is missing', async () => {
    const launcher = await stagePackage(false);
    const run = await runLauncher(launcher, ['--version']);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('drop:');
    expect(run.stderr).toMatch(/postinstall|reinstall/);
  });
});
