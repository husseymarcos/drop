import { afterEach, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import {
  DROP_BIN,
  makeTempDir,
  removeTempDir,
  startDrop,
  writeSizedFile,
  type RunningDrop,
} from './harness.ts';

describe.skipIf(!DROP_BIN)('drop binary file downloads', () => {
  let dir: string;
  let running: RunningDrop[] = [];

  afterEach(async () => {
    for (const drop of running) {
      if (!drop.exited()) await drop.stop('SIGKILL').catch(() => 0);
    }
    running = [];
    if (dir) await removeTempDir(dir);
  });

  async function share(fileName: string, content: string | Uint8Array): Promise<RunningDrop> {
    dir = await makeTempDir();
    const filePath = join(dir, fileName);
    await Bun.write(filePath, content);
    const drop = await startDrop([filePath, '-t', '60s']);
    running.push(drop);
    return drop;
  }

  function baseOf(drop: RunningDrop): string {
    return `http://127.0.0.1:${drop.port}`;
  }

  it('prints a slug url and serves the download page', async () => {
    const drop = await share('hello.txt', 'hello world\n');
    const slug = new URL(drop.url).pathname;
    expect(slug).toMatch(/^\/[a-z]+(?:-[a-z]+)*-[a-z0-9]{8}$/);
    expect(drop.stdout()).toContain('hello.txt · 12 Bytes');
    expect(drop.stdout()).toContain(`http://127.0.0.1:${drop.port}${slug}`);

    const response = await fetch(drop.url);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const page = await response.text();
    expect(page).toContain('<title>hello.txt · Drop</title>');
    expect(page).toContain('12 Bytes');
    expect(page).toContain(`href="${slug}?download=1"`);
    expect(page).toContain('data-expires-at="');
  });

  it('serves exact bytes and headers for a text file', async () => {
    const drop = await share('hello.txt', 'hello world\n');
    const response = await fetch(`${drop.url}?download=1`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain;charset=utf-8');
    expect(response.headers.get('content-length')).toBe('12');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="hello.txt"; filename*=UTF-8''hello.txt`,
    );
    expect(await response.text()).toBe('hello world\n');

    const again = await fetch(`${drop.url}?download=1`);
    expect(again.status).toBe(200);
    expect(await again.text()).toBe('hello world\n');
  });

  it('serves an empty file with content-length 0', async () => {
    const drop = await share('empty.txt', '');
    const page = await (await fetch(drop.url)).text();
    expect(page).toContain('<title>empty.txt · Drop</title>');
    expect(page).toContain('0 Bytes');

    const response = await fetch(`${drop.url}?download=1`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-length')).toBe('0');
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="empty.txt"; filename*=UTF-8''empty.txt`,
    );
    expect(await response.arrayBuffer()).toHaveLength(0);
  });

  it('serves a file with a non-ascii name using utf-8 disposition', async () => {
    const drop = await share('informe año.pdf', '%PDF-fake-bytes');
    const page = await (await fetch(drop.url)).text();
    expect(page).toContain('<title>informe año.pdf · Drop</title>');

    const response = await fetch(`${drop.url}?download=1`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-length')).toBe('15');
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="informe a_o.pdf"; filename*=UTF-8''informe%20a%C3%B1o.pdf`,
    );
    expect(await response.text()).toBe('%PDF-fake-bytes');
  });

  it('serves arbitrary binary bytes unchanged', async () => {
    const bytes = new Uint8Array(10000);
    for (let index = 0; index < bytes.length; index++) bytes[index] = index % 256;
    const drop = await share('blob.bin', bytes);
    const response = await fetch(`${drop.url}?download=1`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-length')).toBe('10000');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it('serves the page without download=1 and the file only with download=1', async () => {
    const drop = await share('hello.txt', 'hello world\n');
    for (const suffix of ['', '?download=0', '?download=yes', '?other=1']) {
      const response = await fetch(`${drop.url}${suffix}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(await response.text()).toContain('<title>hello.txt · Drop</title>');
    }
  });

  it('serves two downloads at the same time', async () => {
    dir = await makeTempDir();
    const bigPath = join(dir, 'big.bin');
    const total = 32 * 1024 * 1024;
    await writeSizedFile(bigPath, total, 7);
    const drop = await startDrop([bigPath, '-t', '120s']);
    running.push(drop);

    const firstResponse = await fetch(`${drop.url}?download=1`);
    expect(firstResponse.status).toBe(200);
    expect(firstResponse.headers.get('content-length')).toBe(String(total));
    const firstReader = firstResponse.body!.getReader();
    const firstChunk = await firstReader.read();
    expect(firstChunk.done).toBe(false);
    const firstChunks = [firstChunk.value!];

    const secondResponse = await fetch(`${drop.url}?download=1`);
    expect(secondResponse.status).toBe(200);
    expect(secondResponse.headers.get('content-length')).toBe(String(total));
    const secondBody = new Uint8Array(await secondResponse.arrayBuffer());
    expect(secondBody.byteLength).toBe(total);
    expect(secondBody.every((byte) => byte === 7)).toBe(true);

    for (;;) {
      const next = await firstReader.read();
      if (next.done) break;
      firstChunks.push(next.value);
    }
    const firstBody = new Uint8Array(total);
    let offset = 0;
    for (const chunk of firstChunks) {
      firstBody.set(chunk, offset);
      offset += chunk.byteLength;
    }
    expect(offset).toBe(total);
    expect(firstBody.every((byte) => byte === 7)).toBe(true);
  }, 30000);

  it('answers 404 with the not-found page for unknown paths', async () => {
    const drop = await share('hello.txt', 'hello world\n');
    for (const path of ['/', '/nope-not-real', '/a/b', '/_/nope.css']) {
      const response = await fetch(`${baseOf(drop)}${path}`);
      expect(response.status).toBe(404);
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('no-store');
      const page = await response.text();
      expect(page).toContain('<title>Nothing here · Drop</title>');
      expect(page).toContain('Nothing at this link');
    }
  });

  it('answers 404 for other methods and for uploads when not receiving', async () => {
    const drop = await share('hello.txt', 'hello world\n');
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const response = await fetch(drop.url, { method, body: 'x' });
      expect(response.status).toBe(404);
      expect(await response.text()).toContain('Nothing at this link');
    }
    const head = await fetch(drop.url, { method: 'HEAD' });
    expect(head.status).toBe(404);

    const form = new FormData();
    form.append('file', new Blob(['data']), 'up.txt');
    const upload = await fetch(`${baseOf(drop)}/_/upload`, { method: 'POST', body: form });
    expect(upload.status).toBe(404);
    expect(await upload.text()).toContain('Nothing at this link');

    const uploadPage = await fetch(`${baseOf(drop)}/_/upload`);
    expect(uploadPage.status).toBe(404);
  });

  it('serves every asset the pages request', async () => {
    const drop = await share('hello.txt', 'hello world\n');
    const page = await (await fetch(drop.url)).text();
    const references = new Set<string>();
    for (const match of page.matchAll(/(?:href|src)="(\/_\/[^"]+)"/g)) {
      references.add(match[1]!);
    }
    const fontsCss = await (await fetch(`${baseOf(drop)}/_/fonts.css`)).text();
    for (const match of fontsCss.matchAll(/url\('(\/_\/[^']+)'\)/g)) {
      references.add(match[1]!);
    }
    expect([...references].sort()).toEqual([
      '/_/countdown.js',
      '/_/favicon.svg',
      '/_/fonts.css',
      '/_/fonts/figtree.woff2',
      '/_/fonts/fredoka.woff2',
      '/_/ticket.css',
      '/_/ticket.js',
    ]);

    const contentTypes: Record<string, string> = {
      '/_/countdown.js': 'application/javascript; charset=utf-8',
      '/_/favicon.svg': 'image/svg+xml',
      '/_/fonts.css': 'text/css; charset=utf-8',
      '/_/fonts/figtree.woff2': 'font/woff2',
      '/_/fonts/fredoka.woff2': 'font/woff2',
      '/_/ticket.css': 'text/css; charset=utf-8',
      '/_/ticket.js': 'application/javascript; charset=utf-8',
    };
    for (const [path, contentType] of Object.entries(contentTypes)) {
      const response = await fetch(`${baseOf(drop)}${path}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(contentType);
      const body = await response.arrayBuffer();
      expect(body.byteLength).toBeGreaterThan(0);
      expect(response.headers.get('content-length')).toBe(String(body.byteLength));
    }
  });
});
