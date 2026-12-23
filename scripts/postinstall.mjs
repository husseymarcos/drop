import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export class InstallError extends Error {}

const repo = 'husseymarcos/drop';
const releasesApi = `https://api.github.com/repos/${repo}/releases?per_page=100`;
const releaseBase = `https://github.com/${repo}/releases/download`;

export function resolveAsset({ platform, arch, translated = false }) {
  let os;
  if (platform === 'darwin') {
    os = 'darwin';
  }
  else if (platform === 'linux') {
    os = 'linux';
  }
  else if (platform === 'win32') {
    throw new InstallError('Windows is not supported: there is no Blood build of drop for Windows. Supported: macOS (Apple silicon), Linux (x64, arm64)');
  }
  else {
    throw new InstallError(`unsupported OS ${platform}. Supported: macOS (Apple silicon), Linux (x64, arm64)`);
  }
  let normalized;
  if (arch === 'arm64') {
    normalized = 'arm64';
  }
  else if (arch === 'x64') {
    normalized = 'x64';
  }
  else {
    throw new InstallError(`unsupported CPU ${arch}. Supported: arm64, x86_64`);
  }
  if (os === 'darwin' && normalized === 'x64') {
    if (translated) {
      normalized = 'arm64';
    }
    else {
      throw new InstallError('Intel Macs (macOS x86_64) are not supported: Blood v0.0.19 has no macOS x86_64 build, so there is no drop binary for Intel Macs. Supported: Apple silicon Macs, Linux (x64, arm64)');
    }
  }
  return `drop-${os}-${normalized}`;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function selectReleaseTag(releases, packageVersion) {
  const base = escapeRegExp(packageVersion);
  const pattern = new RegExp(`^v${base}(?:-blood\\.\\d+)?$`);
  for (const release of releases) {
    const tag = release?.tag_name;
    if (typeof tag === 'string' && pattern.test(tag)) {
      return tag;
    }
  }
  return null;
}

export function resolveDownloadBase({ downloadBase, version, packageVersion, latestTag }) {
  if (downloadBase) {
    return downloadBase.replace(/\/+$/, '');
  }
  if (version && version !== 'latest') {
    return `${releaseBase}/${version}`;
  }
  if (!latestTag) {
    throw new InstallError(`no Blood release found for drop ${packageVersion}: no published v${packageVersion} or v${packageVersion}-blood.N release to download. Set DROP_VERSION to a release tag (for example DROP_VERSION=v${packageVersion}-blood.1) and retry`);
  }
  return `${releaseBase}/${latestTag}`;
}

export function parseChecksum(checksumsText, asset) {
  for (const line of checksumsText.split('\n')) {
    const parts = line.trim().split(/\s+/).filter(Boolean);
    if (parts.length < 2) {
      continue;
    }
    const name = parts[parts.length - 1].replace(/^\*/, '');
    if (name === asset) {
      return parts[0];
    }
  }
  throw new InstallError(`no checksum listed for ${asset}`);
}

export function downloadUrl(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const transport = url.startsWith('https:') ? httpsGet : httpGet;
    const request = transport(url, { headers: { 'user-agent': 'drop-postinstall' } }, (response) => {
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if (status >= 300 && status < 400 && location && redirects < 5) {
        response.resume();
        resolve(downloadUrl(new URL(location, url).href, redirects + 1));
        return;
      }
      if (status !== 200) {
        response.resume();
        reject(new Error(`unexpected status ${status} for ${url}`));
        return;
      }
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve(Buffer.concat(chunks)));
      response.on('error', reject);
    });
    request.setTimeout(60000, () => {
      request.destroy(new Error(`timed out downloading ${url}`));
    });
    request.on('error', reject);
  });
}

async function fetchReleasesDefault() {
  const body = await downloadUrl(releasesApi);
  return JSON.parse(body.toString('utf8'));
}

async function detectTranslated(platform, arch) {
  if (platform !== 'darwin' || arch !== 'x64') {
    return false;
  }
  try {
    const { stdout } = await execFileAsync('sysctl', ['-n', 'sysctl.proc_translated'], { encoding: 'utf8' });
    return stdout.trim() === '1';
  }
  catch {
    return false;
  }
}

async function smokeDefault(binaryPath) {
  const { stdout } = await execFileAsync(binaryPath, ['--version'], { encoding: 'utf8', timeout: 15000 });
  return stdout;
}

export async function runPostinstall({
  platform = process.platform,
  arch = process.arch,
  translated,
  version = process.env.DROP_VERSION,
  downloadBase = process.env.DROP_DOWNLOAD_BASE,
  packageVersion,
  targetDir,
  download = downloadUrl,
  fetchReleases = fetchReleasesDefault,
  smoke = smokeDefault,
  log = line => console.log(line),
}) {
  const isTranslated = translated ?? await detectTranslated(platform, arch);
  const asset = resolveAsset({ platform, arch, translated: isTranslated });

  let base;
  let label = 'latest';
  if (downloadBase) {
    base = resolveDownloadBase({ downloadBase, packageVersion, latestTag: null });
    label = base;
  }
  else if (version && version !== 'latest') {
    base = resolveDownloadBase({ version, packageVersion, latestTag: null });
    label = version;
  }
  else {
    let releases;
    try {
      releases = await fetchReleases();
    }
    catch {
      throw new InstallError(`could not fetch the release list from ${releasesApi}; set DROP_VERSION to a release tag or DROP_DOWNLOAD_BASE to a release mirror and retry`);
    }
    const tag = selectReleaseTag(releases, packageVersion);
    base = resolveDownloadBase({ version: 'latest', packageVersion, latestTag: tag });
    label = tag;
  }

  log(`Downloading ${asset} (${label})...`);
  const assetUrl = `${base}/${asset}`;
  let binary;
  try {
    binary = await download(assetUrl);
  }
  catch {
    throw new InstallError(`could not download ${assetUrl}`);
  }
  const checksumsUrl = `${base}/checksums.txt`;
  let checksumsText;
  try {
    checksumsText = (await download(checksumsUrl)).toString('utf8');
  }
  catch {
    throw new InstallError(`could not download ${checksumsUrl}`);
  }

  const expected = parseChecksum(checksumsText, asset);
  const actual = createHash('sha256').update(binary).digest('hex');
  if (expected !== actual) {
    throw new InstallError(`checksum mismatch for ${asset}`);
  }

  try {
    await mkdir(targetDir, { recursive: true });
  }
  catch {
    throw new InstallError(`cannot create install directory ${targetDir}; check permissions and retry`);
  }
  const binaryPath = join(targetDir, 'drop');
  const staged = join(targetDir, `.drop-staged-${process.pid}`);
  await writeFile(staged, binary);
  await chmod(staged, 0o755);

  let printedVersion;
  try {
    printedVersion = (await smoke(staged)).trim();
    if (!printedVersion) {
      throw new Error('binary printed no version');
    }
  }
  catch {
    await rm(staged, { force: true });
    throw new InstallError('the new binary does not run on this machine and nothing was installed (on Linux, drop needs glibc 2.36 or newer); see the platform requirements on the release page');
  }
  await rename(staged, binaryPath);
  log(`Installed drop ${printedVersion} to ${binaryPath}`);
  return { asset, printedVersion, binaryPath };
}

export function isSourceCheckout(root) {
  return existsSync(join(root, 'blood')) || existsSync(join(root, '.git'));
}

const entry = process.argv[1];
const isMain = typeof entry === 'string' && entry.length > 0
  && import.meta.url === pathToFileURL(entry).href;

if (isMain) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  if (isSourceCheckout(root)) {
    console.log('drop install: source checkout detected; skipping the Blood binary download (the packed npm package and install.sh fetch it)');
  }
  else {
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    try {
      await runPostinstall({
        packageVersion: manifest.version,
        targetDir: join(root, 'vendor'),
      });
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`drop install: ${message}`);
      process.exit(1);
    }
  }
}
