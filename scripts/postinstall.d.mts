export class InstallError extends Error {}

export function resolveAsset(options: {
  platform: string;
  arch: string;
  translated?: boolean;
}): string;

export function selectReleaseTag(
  releases: Array<{ tag_name?: unknown }>,
  packageVersion: string,
): string | null;

export function resolveDownloadBase(options: {
  downloadBase?: string;
  version?: string;
  packageVersion: string;
  latestTag?: string | null;
}): string;

export function parseChecksum(checksumsText: string, asset: string): string;

export function downloadUrl(url: string, redirects?: number): Promise<Buffer>;

export interface PostinstallOptions {
  platform?: string;
  arch?: string;
  translated?: boolean;
  version?: string;
  downloadBase?: string;
  packageVersion: string;
  targetDir: string;
  download?: (url: string) => Promise<Buffer>;
  fetchReleases?: () => Promise<Array<{ tag_name?: unknown }>>;
  smoke?: (binaryPath: string) => Promise<string>;
  log?: (line: string) => void;
}

export interface PostinstallResult {
  asset: string;
  printedVersion: string;
  binaryPath: string;
}

export function runPostinstall(options: PostinstallOptions): Promise<PostinstallResult>;

export function isSourceCheckout(root: string): boolean;
