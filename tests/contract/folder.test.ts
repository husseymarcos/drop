import { afterEach, describe, expect, it } from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DROP_BIN,
  makeTempDir,
  parseTar,
  removeTempDir,
  startDrop,
  type RunningDrop,
} from './harness.ts';

const decoder = new TextDecoder();

describe.skipIf(!DROP_BIN)('drop binary folder shares', () => {
  let dir: string;
  let running: RunningDrop[] = [];

  afterEach(async () => {
    for (const drop of running) {
      if (!drop.exited()) await drop.stop('SIGKILL').catch(() => 0);
    }
    running = [];
    if (dir) await removeTempDir(dir);
  });

  it('serves a folder as a tar with nested, empty, and long-path files', async () => {
    dir = await makeTempDir();
    const folder = join(dir, 'myfolder');
    const longName = `${'x'.repeat(120)}.txt`;
    const longPath = `${'d'.repeat(60)}/${'e'.repeat(60)}/deep.txt`;
    await mkdir(join(folder, 'nested', 'deep'), { recursive: true });
    await mkdir(join(folder, 'emptydir'), { recursive: true });
    await mkdir(join(folder, 'd'.repeat(60), 'e'.repeat(60)), { recursive: true });
    await writeFile(join(folder, 'a.txt'), 'A');
    await writeFile(join(folder, 'empty.txt'), '');
    await writeFile(join(folder, 'nested', 'b.txt'), 'BEE');
    await writeFile(join(folder, 'nested', 'deep', 'c.txt'), 'CEE');
    await writeFile(join(folder, longName), 'LONG');
    await writeFile(join(folder, longPath), 'DEEP');

    const drop = await startDrop([folder, '-t', '60s']);
    running.push(drop);

    const pageResponse = await fetch(drop.url);
    expect(pageResponse.status).toBe(200);
    const page = await pageResponse.text();
    expect(page).toContain('<title>myfolder.tar · Drop</title>');

    const response = await fetch(`${drop.url}?download=1`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/x-tar');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="myfolder.tar"; filename*=UTF-8''myfolder.tar`,
    );

    const body = new Uint8Array(await response.arrayBuffer());
    const files = [
      { path: 'a.txt', content: 'A' },
      { path: 'empty.txt', content: '' },
      { path: 'nested/b.txt', content: 'BEE' },
      { path: 'nested/deep/c.txt', content: 'CEE' },
      { path: longName, content: 'LONG' },
      { path: longPath, content: 'DEEP' },
    ];
    const contentLength = response.headers.get('content-length');
    if (contentLength !== null) {
      expect(Number(contentLength)).toBe(body.byteLength);
    }
    expect(body.byteLength % 512).toBe(0);
    expect(body.slice(-1024).every((byte) => byte === 0)).toBe(true);

    const entries = parseTar(body);
    expect(entries.map((entry) => entry.path).sort()).toEqual(
      files.map((file) => file.path).sort(),
    );
    const byPath = new Map(entries.map((entry) => [entry.path, entry.content]));
    for (const file of files) {
      expect(decoder.decode(byPath.get(file.path))).toBe(file.content);
    }
  });

  it('serves an empty folder as a tar of zero blocks', async () => {
    dir = await makeTempDir();
    const folder = join(dir, 'emptyfolder');
    await mkdir(folder, { recursive: true });

    const drop = await startDrop([folder, '-t', '60s']);
    running.push(drop);

    const page = await (await fetch(drop.url)).text();
    expect(page).toContain('<title>emptyfolder.tar · Drop</title>');

    const response = await fetch(`${drop.url}?download=1`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="emptyfolder.tar"; filename*=UTF-8''emptyfolder.tar`,
    );
    const body = new Uint8Array(await response.arrayBuffer());
    expect(body.byteLength).toBe(1024);
    expect(body.every((byte) => byte === 0)).toBe(true);
    expect(parseTar(body)).toEqual([]);
  });
});
