import { afterEach, describe, expect, it } from 'bun:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DROP_BIN,
  expectPortClosed,
  freePort,
  makeTempDir,
  removeTempDir,
  startDrop,
  writeSizedFile,
  type RunningDrop,
} from './harness.ts';

describe.skipIf(!DROP_BIN)('drop binary lifecycle', () => {
  let dirs: string[] = [];
  let running: RunningDrop[] = [];

  afterEach(async () => {
    for (const drop of running) {
      if (!drop.exited()) await drop.stop('SIGKILL').catch(() => 0);
    }
    running = [];
    for (const dir of dirs) await removeTempDir(dir);
    dirs = [];
  });

  async function tempDir(): Promise<string> {
    const dir = await makeTempDir();
    dirs.push(dir);
    return dir;
  }

  async function helloFixture(): Promise<string> {
    const dir = await tempDir();
    const filePath = join(dir, 'hello.txt');
    await writeFile(filePath, 'hello world\n');
    return filePath;
  }

  async function serveHello(args: string[] = ['-t', '60s']): Promise<RunningDrop> {
    const filePath = await helloFixture();
    const drop = await startDrop([filePath, ...args]);
    running.push(drop);
    return drop;
  }

  it('exits 0 and closes the port when the time expires', async () => {
    const drop = await serveHello(['-t', '1s']);
    const page = await fetch(drop.url);
    expect(page.status).toBe(200);
    await page.text();

    const startedAt = Date.now();
    const exitCode = await drop.waitExit(10000);
    expect(exitCode).toBe(0);
    expect(Date.now() - startedAt).toBeLessThan(9000);
    expect(drop.stdout()).toContain('Time is up. The link no longer works.');
    expect(drop.stderr()).toBe('');
    await expectPortClosed(drop.port);
  });

  it('exits 0 after a bare-seconds duration', async () => {
    const drop = await serveHello(['-t', '2']);
    expect((await fetch(drop.url)).status).toBe(200);
    const startedAt = Date.now();
    expect(await drop.waitExit(10000)).toBe(0);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1000);
    expect(drop.stdout()).toContain('Time is up. The link no longer works.');
    await expectPortClosed(drop.port);
  });

  it('exits 0 and closes the port on SIGINT', async () => {
    const drop = await serveHello();
    expect((await fetch(drop.url)).status).toBe(200);
    expect(await drop.stop('SIGINT')).toBe(0);
    expect(drop.stdout()).toContain('Stopped. The link no longer works.');
    expect(drop.stderr()).toBe('');
    await expectPortClosed(drop.port);
  });

  it('exits 0 and closes the port on SIGTERM', async () => {
    const drop = await serveHello();
    expect((await fetch(drop.url)).status).toBe(200);
    expect(await drop.stop('SIGTERM')).toBe(0);
    expect(drop.stdout()).toContain('Stopped. The link no longer works.');
    await expectPortClosed(drop.port);
  });

  async function consecutiveFreePorts(): Promise<number> {
    for (let attempt = 0; attempt < 50; attempt++) {
      const first = await freePort();
      let firstServer: { stop: () => void } | undefined;
      let secondServer: { stop: () => void } | undefined;
      try {
        firstServer = Bun.listen({ hostname: '127.0.0.1', port: first, socket: { data() {} } });
        secondServer = Bun.listen({
          hostname: '127.0.0.1',
          port: first + 1,
          socket: { data() {} },
        });
        secondServer.stop();
        firstServer.stop();
        return first;
      }
      catch {
        firstServer?.stop();
        secondServer?.stop();
      }
    }
    throw new Error('could not find two consecutive free ports');
  }

  it('moves to the next free port when the chosen port is taken', async () => {
    const filePath = await helloFixture();
    const takenPort = await consecutiveFreePorts();
    const blocker = Bun.listen({ hostname: '127.0.0.1', port: takenPort, socket: { data() {} } });
    try {
      const drop = await startDrop([filePath, '-t', '60s'], { port: takenPort });
      running.push(drop);
      expect(drop.port).toBe(takenPort + 1);
      expect(new URL(drop.url).port).toBe(String(takenPort + 1));
      const page = await (await fetch(drop.url)).text();
      expect(page).toContain('<title>hello.txt · Drop</title>');
      expect(await drop.stop('SIGINT')).toBe(0);
    }
    finally {
      blocker.stop();
    }
    await expectPortClosed(takenPort + 1);
  });

  async function drainExpectingFailure(
    reader: { read: () => Promise<{ done: boolean; value?: Uint8Array }> },
    firstBytes: number,
    total: number,
  ): Promise<void> {
    let received = firstBytes;
    let failure: unknown;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        received += next.value?.byteLength ?? 0;
      }
    }
    catch (error) {
      failure = error;
    }
    expect(failure).toBeDefined();
    expect(received).toBeLessThan(total);
  }

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    it(`aborts a download in progress on ${signal}`, async () => {
      const dir = await tempDir();
      const bigPath = join(dir, 'big.bin');
      const total = 64 * 1024 * 1024;
      await writeSizedFile(bigPath, total, 7);

      const drop = await startDrop([bigPath, '-t', '120s']);
      running.push(drop);

      const response = await fetch(`${drop.url}?download=1`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-length')).toBe(String(total));
      const reader = response.body!.getReader();
      const first = await reader.read();
      expect(first.done).toBe(false);
      expect(first.value!.byteLength).toBeGreaterThan(0);

      expect(await drop.stop(signal)).toBe(0);
      await expectPortClosed(drop.port);
      await drainExpectingFailure(reader, first.value!.byteLength, total);
    });
  }

  it('aborts a download in progress when the time expires', async () => {
    const dir = await tempDir();
    const bigPath = join(dir, 'big.bin');
    const total = 64 * 1024 * 1024;
    await writeSizedFile(bigPath, total, 11);

    const drop = await startDrop([bigPath, '-t', '2s']);
    running.push(drop);

    const response = await fetch(`${drop.url}?download=1`);
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);

    expect(await drop.waitExit(10000)).toBe(0);
    await drainExpectingFailure(reader, first.value!.byteLength, total);
  });
});
