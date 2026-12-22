import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const DROP_BIN = process.env.DROP_BIN
  ? (process.env.DROP_BIN.includes('/') ? resolve(process.env.DROP_BIN) : process.env.DROP_BIN)
  : undefined;

export type CliResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type RunningDrop = {
  proc: ReturnType<typeof Bun.spawn>;
  port: number;
  url: string;
  stdout: () => string;
  stderr: () => string;
  exited: () => boolean;
  waitExit: (timeoutMs?: number) => Promise<number>;
  stop: (signal?: 'SIGINT' | 'SIGTERM' | 'SIGKILL') => Promise<number>;
};

const URL_PATTERN = /http:\/\/127\.0\.0\.1:(\d+)(\/[a-z0-9-]*)?/g;

export function freePort(): Promise<number> {
  return new Promise((resolvePort) => {
    const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
    const port = server.port ?? 0;
    server.stop();
    resolvePort(port);
  });
}

export async function makeTempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'drop-contract-'));
}

export async function removeTempDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}

export async function runCli(args: string[], timeoutMs = 10000): Promise<CliResult> {
  const binary = requireBinary();
  const proc = Bun.spawn([binary, ...args], { stdout: 'pipe', stderr: 'pipe' });
  const stdoutPromise = new Response(proc.stdout).text();
  const stderrPromise = new Response(proc.stderr).text();
  const exitPromise = proc.exited;
  const timeout = new Promise<never>((_resolve, reject) => {
    setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`drop ${args.join(' ')} did not exit within ${timeoutMs}ms`));
    }, timeoutMs);
  });
  const exitCode = await Promise.race([exitPromise, timeout]);
  return { exitCode, stdout: await stdoutPromise, stderr: await stderrPromise };
}

export async function startDrop(
  args: string[],
  options: { port?: number; timeoutMs?: number } = {},
): Promise<RunningDrop> {
  const binary = requireBinary();
  const port = options.port ?? await freePort();
  const proc = Bun.spawn(
    [binary, ...args, '-p', String(port), '--host', '127.0.0.1'],
    { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' },
  );

  let stdoutText = '';
  let stderrText = '';
  let exitCode: number | undefined;
  proc.exited.then((code) => {
    exitCode = code;
  });

  void (async () => {
    try {
      const decoder = new TextDecoder();
      const reader = proc.stdout.getReader();
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        stdoutText += decoder.decode(chunk.value, { stream: true });
      }
    }
    catch {
      return;
    }
  })();

  void (async () => {
    try {
      stderrText = await new Response(proc.stderr).text();
    }
    catch {
      return;
    }
  })();

  const deadline = Date.now() + (options.timeoutMs ?? 15000);
  let url = '';
  let advertisedPort = port;
  while (Date.now() < deadline) {
    const match = [...stdoutText.matchAll(new RegExp(URL_PATTERN.source, 'g'))].at(-1);
    if (match) {
      url = match[0];
      advertisedPort = Number(match[1]);
      break;
    }
    if (exitCode !== undefined) break;
    await Bun.sleep(25);
  }

  const running: RunningDrop = {
    proc,
    port: advertisedPort,
    url,
    stdout: () => stdoutText,
    stderr: () => stderrText,
    exited: () => exitCode !== undefined,
    waitExit: async (timeoutMs = 15000) => {
      const waitDeadline = Date.now() + timeoutMs;
      while (exitCode === undefined && Date.now() < waitDeadline) {
        await Bun.sleep(25);
      }
      if (exitCode === undefined) {
        proc.kill('SIGKILL');
        throw new Error(`drop did not exit within ${timeoutMs}ms; stdout: ${stdoutText}`);
      }
      return exitCode;
    },
    stop: async (signal = 'SIGINT') => {
      if (exitCode === undefined) proc.kill(signal);
      return running.waitExit();
    },
  };

  if (!url) {
    const code = exitCode;
    if (code === undefined) proc.kill('SIGKILL');
    throw new Error(
      `drop did not print a 127.0.0.1 URL (exit=${code}); `
      + `stdout: ${stdoutText}; stderr: ${stderrText}`,
    );
  }
  return running;
}

export async function expectPortClosed(port: number): Promise<void> {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const socket = connect({ host: '127.0.0.1', port });
    const timer = setTimeout(() => {
      socket.destroy();
      rejectPromise(new Error(`port ${port} still accepts connections (connect timed out)`));
    }, 2000);
    socket.once('error', (error) => {
      clearTimeout(timer);
      if ((error as { code?: string }).code === 'ECONNREFUSED') {
        resolvePromise(undefined);
      }
      else {
        rejectPromise(error);
      }
    });
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      rejectPromise(new Error(`port ${port} still accepts connections`));
    });
  });
}

export async function writeSizedFile(path: string, size: number, fill: number): Promise<void> {
  const chunk = new Uint8Array(1024 * 1024).fill(fill);
  const writer = Bun.file(path).writer();
  let remaining = size;
  while (remaining > 0) {
    const count = Math.min(remaining, chunk.length);
    await writer.write(chunk.slice(0, count));
    remaining -= count;
  }
  await writer.end();
}

export type TarFileEntry = {
  path: string;
  content: Uint8Array;
};

const BLOCK = 512;
const decoder = new TextDecoder();

function padded(size: number): number {
  return Math.ceil(size / BLOCK) * BLOCK;
}

function cstring(bytes: Uint8Array, start: number, length: number): string {
  const slice = bytes.slice(start, start + length);
  const end = slice.indexOf(0);
  return decoder.decode(end === -1 ? slice : slice.slice(0, end));
}

function parseOctal(bytes: Uint8Array, start: number, length: number): number {
  const text = decoder.decode(bytes.slice(start, start + length)).replace(/\0.*$/s, '').trim();
  return text === '' ? 0 : Number.parseInt(text, 8);
}

function parsePaxPath(content: Uint8Array): string {
  let offset = 0;
  while (offset < content.length) {
    const space = content.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number.parseInt(decoder.decode(content.slice(offset, space)), 10);
    if (!Number.isFinite(length) || length <= 0) break;
    const record = decoder.decode(content.slice(offset, offset + length));
    const pathMatch = record.match(/ path=([^\n]*)\n$/);
    if (pathMatch) return pathMatch[1]!;
    offset += length;
  }
  throw new Error('pax header without a path record');
}

export function parseTar(bytes: Uint8Array): TarFileEntry[] {
  const entries: TarFileEntry[] = [];
  let offset = 0;
  let pendingPath: string | undefined;
  while (offset + BLOCK <= bytes.length) {
    const header = bytes.slice(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const magic = cstring(header, 257, 6);
    if (!magic.startsWith('ustar')) {
      throw new Error(`tar header at ${offset} has magic ${JSON.stringify(magic)}`);
    }
    const storedChecksum = parseOctal(header, 148, 8);
    let checksum = 0;
    for (let index = 0; index < BLOCK; index++) {
      checksum += index >= 148 && index < 156 ? 0x20 : header[index]!;
    }
    if (checksum !== storedChecksum) {
      throw new Error(`tar header at ${offset} checksum ${checksum} != ${storedChecksum}`);
    }
    const size = parseOctal(header, 124, 12);
    const type = String.fromCharCode(header[156]!);
    const content = bytes.slice(offset + BLOCK, offset + BLOCK + size);
    if (type === 'x') {
      pendingPath = parsePaxPath(content);
    }
    else if (type === '0' || type === '\0') {
      const prefix = cstring(header, 345, 155);
      const name = cstring(header, 0, 100);
      entries.push({ path: pendingPath ?? (prefix ? `${prefix}/${name}` : name), content });
      pendingPath = undefined;
    }
    else {
      throw new Error(`unexpected tar entry type ${JSON.stringify(type)} at ${offset}`);
    }
    offset += BLOCK + padded(size);
  }
  if (pendingPath !== undefined) throw new Error('tar ends after a pax header');
  return entries;
}

function requireBinary(): string {
  if (!DROP_BIN) throw new Error('DROP_BIN is not set');
  return DROP_BIN;
}
