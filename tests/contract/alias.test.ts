import { afterEach, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import {
  DROP_BIN,
  freePort,
  makeTempDir,
  removeTempDir,
  startDrop,
  type RunningDrop,
} from './harness.ts';

describe.skipIf(!DROP_BIN)('drop binary alias shares', () => {
  let dir: string;
  let running: RunningDrop[] = [];

  afterEach(async () => {
    for (const drop of running) {
      if (!drop.exited()) await drop.stop('SIGKILL').catch(() => 0);
    }
    running = [];
    if (dir) await removeTempDir(dir);
  });

  async function fileFixture(): Promise<string> {
    dir = await makeTempDir();
    const filePath = join(dir, 'hello.txt');
    await Bun.write(filePath, 'hello world\n');
    return filePath;
  }

  it('publishes the alias urls and serves the drop at the root path', async () => {
    const filePath = await fileFixture();
    const port = await freePort();
    const drop = await startDrop([filePath, '-t', '60s', '-a', 'contractalias.local'], { port });
    running.push(drop);

    expect(drop.stdout()).toContain(`http://contractalias.local:${port}/`);
    expect(drop.stdout()).toContain(
      `http://127.0.0.1:${port}/   (use this one if the .local name does not open)`,
    );
    expect(drop.url).toBe(`http://127.0.0.1:${port}/`);

    const pageResponse = await fetch(`http://127.0.0.1:${port}/`);
    expect(pageResponse.status).toBe(200);
    expect(pageResponse.headers.get('cache-control')).toBe('no-store');
    const page = await pageResponse.text();
    expect(page).toContain('<title>hello.txt · Drop</title>');
    expect(page).toContain('href="/?download=1"');

    const download = await fetch(`http://127.0.0.1:${port}/?download=1`);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-length')).toBe('12');
    expect(download.headers.get('content-disposition')).toBe(
      `attachment; filename="hello.txt"; filename*=UTF-8''hello.txt`,
    );
    expect(await download.text()).toBe('hello world\n');
  });

  it('answers 404 for slug paths and other methods in alias mode', async () => {
    const filePath = await fileFixture();
    const port = await freePort();
    const drop = await startDrop([filePath, '-t', '60s', '-a', 'contractalias'], { port });
    running.push(drop);

    const slug = await fetch(`http://127.0.0.1:${port}/brave-otter-k7m2q9xd`);
    expect(slug.status).toBe(404);
    expect(await slug.text()).toContain('Nothing at this link');

    const post = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: 'x' });
    expect(post.status).toBe(404);
  });
});
