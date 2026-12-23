import { afterEach, describe, expect, it } from 'bun:test';
import {
  DROP_BIN,
  parseTar,
  startDrop,
  type RunningDrop,
} from './harness.ts';

type UploadResponse = {
  path: string;
  fileName: string;
  expiresAt: string;
  fileSize: number;
  mimeType: string;
};

describe.skipIf(!DROP_BIN)('drop binary receive mode', () => {
  let running: RunningDrop[] = [];

  afterEach(async () => {
    for (const drop of running) {
      if (!drop.exited()) await drop.stop('SIGKILL').catch(() => 0);
    }
    running = [];
  });

  async function receive(extraArgs: string[] = []): Promise<RunningDrop> {
    const drop = await startDrop(['receive', '-t', '60s', ...extraArgs]);
    running.push(drop);
    return drop;
  }

  function baseOf(drop: RunningDrop): string {
    return `http://127.0.0.1:${drop.port}`;
  }

  function fileForm(name: string, content: string | Blob): FormData {
    const form = new FormData();
    form.append('file', typeof content === 'string' ? new Blob([content], { type: 'text/plain' }) : content, name);
    return form;
  }

  it('serves the upload page at the root path', async () => {
    const drop = await receive();
    expect(drop.url).toBe(`http://127.0.0.1:${drop.port}/`);
    expect(drop.stdout()).toContain('Receiving files (up to 1 GB per upload)');

    const response = await fetch(`${baseOf(drop)}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const page = await response.text();
    expect(page).toContain('<title>Send a file · Drop</title>');
    expect(page).toContain('Send a file to this computer');
    expect(page).toContain('data-drop-root="1"');
    expect(page).toContain('src="/_/upload.js"');

    const uploadJs = await fetch(`${baseOf(drop)}/_/upload.js`);
    expect(uploadJs.status).toBe(200);
    expect(uploadJs.headers.get('content-type')).toBe('application/javascript; charset=utf-8');
    expect(uploadJs.headers.get('content-length')).toBe(
      String((await uploadJs.arrayBuffer()).byteLength),
    );
  });

  it('accepts one file upload and serves it back', async () => {
    const drop = await receive();
    const response = await fetch(`${baseOf(drop)}/_/upload`, {
      method: 'POST',
      body: fileForm('one.txt', 'file-content'),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    const upload = await response.json() as UploadResponse;
    expect(upload.path).toMatch(/^\/[a-z]+(?:-[a-z]+)*-[a-z0-9]{8}$/);
    expect(upload.fileName).toBe('one.txt');
    expect(upload.fileSize).toBe(12);
    expect(upload.mimeType).toBe('text/plain');
    expect(Number.isNaN(Date.parse(upload.expiresAt))).toBe(false);
    expect(Date.parse(upload.expiresAt)).toBeGreaterThan(Date.now());

    const page = await (await fetch(`${baseOf(drop)}${upload.path}`)).text();
    expect(page).toContain('<title>one.txt · Drop</title>');

    for (let attempt = 0; attempt < 2; attempt++) {
      const download = await fetch(`${baseOf(drop)}${upload.path}?download=1`);
      expect(download.status).toBe(200);
      expect(download.headers.get('content-length')).toBe('12');
      expect(download.headers.get('content-disposition')).toBe(
        `attachment; filename="one.txt"; filename*=UTF-8''one.txt`,
      );
      expect(await download.text()).toBe('file-content');
    }
  });

  it('accepts a folder upload and serves it back as a tar', async () => {
    const drop = await receive();
    const form = new FormData();
    form.append('directoryName', 'myfolder');
    form.append('file', new Blob(['A']), 'myfolder/a.txt');
    form.append('file', new Blob(['BEE']), 'myfolder/nested/b.txt');
    const response = await fetch(`${baseOf(drop)}/_/upload`, { method: 'POST', body: form });
    expect(response.status).toBe(200);
    const upload = await response.json() as UploadResponse;
    expect(upload.fileName).toBe('myfolder.tar');
    expect(upload.mimeType).toBe('application/x-tar');

    const download = await fetch(`${baseOf(drop)}${upload.path}?download=1`);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition')).toBe(
      `attachment; filename="myfolder.tar"; filename*=UTF-8''myfolder.tar`,
    );
    const body = new Uint8Array(await download.arrayBuffer());
    expect(body.byteLength).toBe(upload.fileSize);
    const byPath = new Map(
      parseTar(body).map((entry) => [entry.path, new TextDecoder().decode(entry.content)]),
    );
    expect([...byPath.keys()].sort()).toEqual(['myfolder/a.txt', 'myfolder/nested/b.txt']);
    expect(byPath.get('myfolder/a.txt')).toBe('A');
    expect(byPath.get('myfolder/nested/b.txt')).toBe('BEE');
  });

  it('rejects an empty form with 400 Missing file and keeps serving', async () => {
    const drop = await receive();
    const empty = await fetch(`${baseOf(drop)}/_/upload`, { method: 'POST', body: new FormData() });
    expect(empty.status).toBe(400);
    expect(await empty.text()).toBe('Missing file');

    const wrongField = new FormData();
    wrongField.append('other', new Blob(['data']), 'up.txt');
    const wrong = await fetch(`${baseOf(drop)}/_/upload`, { method: 'POST', body: wrongField });
    expect(wrong.status).toBe(400);
    expect(await wrong.text()).toBe('Missing file');

    const good = await fetch(`${baseOf(drop)}/_/upload`, {
      method: 'POST',
      body: fileForm('after.txt', 'after-errors'),
    });
    expect(good.status).toBe(200);
  });

  it('rejects a malformed body with 400 Malformed upload', async () => {
    const drop = await receive();
    const response = await fetch(`${baseOf(drop)}/_/upload`, {
      method: 'POST',
      body: 'this is not multipart {{{',
      headers: { 'content-type': 'multipart/form-data; boundary=----contract' },
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('Malformed upload');
  });

  it('rejects an upload over --max-upload with 413', async () => {
    const drop = await receive(['--max-upload', '1kb']);
    expect(drop.stdout()).toContain('Receiving files (up to 1 KB per upload)');

    const tooBig = await fetch(`${baseOf(drop)}/_/upload`, {
      method: 'POST',
      body: fileForm('big.txt', 'y'.repeat(5000)),
    });
    expect(tooBig.status).toBe(413);
    expect(await tooBig.text()).toBe('Upload exceeds the 1 KB limit');

    const withinLimit = await fetch(`${baseOf(drop)}/_/upload`, {
      method: 'POST',
      body: fileForm('small.txt', 'small'),
    });
    expect(withinLimit.status).toBe(200);
  });

  it('answers 404 for GET on the upload endpoint', async () => {
    const drop = await receive();
    const response = await fetch(`${baseOf(drop)}/_/upload`);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('Nothing at this link');
  });
});
