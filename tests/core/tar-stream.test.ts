import { describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildTarStream } from '../../src/core/tar-stream.ts';

const readAll = async (body: Blob | ReadableStream<Uint8Array>): Promise<Uint8Array> =>
  new Uint8Array(await new Response(body).arrayBuffer());

const collectChunks = async (body: Blob | ReadableStream<Uint8Array>): Promise<Uint8Array[]> => {
  const chunks: Uint8Array[] = [];
  for await (const chunk of body instanceof Blob ? body.stream() : body) chunks.push(chunk);
  return chunks;
};

describe('buildTarStream', () => {
  it('streams a tar whose length matches the announced size', async () => {
    const content = buildTarStream([
      { path: 'pkg/a.txt', blob: new Blob(['alpha']) },
      { path: 'pkg/src/b.txt', blob: new Blob(['b'.repeat(1500)]) },
    ], 'pkg');

    const bytes = await readAll(content.body());

    expect(content.fileName).toBe('pkg.tar');
    expect(content.mimeType).toBe('application/x-tar');
    expect(bytes.length).toBe(content.size);
  });

  it('produces an archive that standard readers can unpack', async () => {
    const longPath = `deep/${'nested-folder/'.repeat(10)}file.txt`;
    const content = buildTarStream([
      { path: 'a.txt', blob: new Blob(['alpha']) },
      { path: longPath, blob: new Blob(['long name']) },
    ], 'bundle');

    const files = await new Bun.Archive(await readAll(content.body())).files();

    expect(await files.get('a.txt')?.text()).toBe('alpha');
    expect(await files.get(longPath)?.text()).toBe('long name');
  });

  it('can be streamed more than once', async () => {
    const content = buildTarStream([{ path: 'a.txt', blob: new Blob(['alpha']) }], 'x');
    const first = await readAll(content.body());
    const second = await readAll(content.body());
    expect(second).toEqual(first);
  });

  it('packs small files into few chunks', async () => {
    const entries = Array.from({ length: 500 }, (_, index) => ({
      path: `f${index}.txt`,
      blob: new Blob([`file ${index}`]),
    }));

    const chunks = await collectChunks(buildTarStream(entries, 'many').body());

    expect(chunks.length).toBeLessThan(10);
  });

  it('keeps every file intact when small, large and empty files are mixed', async () => {
    const contents = new Map<string, string>();
    for (let index = 0; index < 300; index++) {
      contents.set(`small/${index}.txt`, `${index}`.repeat(index));
    }
    contents.set('large.bin', 'L'.repeat(700_001));
    for (let index = 0; index < 300; index++) contents.set(`medium/${index}.txt`, 'm'.repeat(5000 + index));
    contents.set(`${'long-folder/'.repeat(12)}file.txt`, 'long path');
    const entries = [...contents].map(([path, text]) => ({ path, blob: new Blob([text]) }));

    const content = buildTarStream(entries, 'mixed');
    const bytes = await readAll(content.body());
    const files = await new Bun.Archive(bytes).files();

    expect(bytes.length).toBe(content.size);
    expect(files.size).toBe(contents.size);
    for (const [path, text] of contents) expect(await files.get(path)?.text()).toBe(text);
  });

  it('keeps later files readable when a small file shrinks after the drop starts', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'drop-shrink-'));
    const shrinking = join(directory, 'shrinking.txt');
    await writeFile(shrinking, 'x'.repeat(2000));
    const content = buildTarStream([
      { path: 'shrinking.txt', blob: Bun.file(shrinking).slice(0, 2000) },
      { path: 'after.txt', blob: new Blob(['still here']) },
    ], 'shrink');
    await writeFile(shrinking, 'x');

    const bytes = await readAll(content.body());
    const files = await new Bun.Archive(bytes).files();

    expect(bytes.length).toBe(content.size);
    expect(await files.get('after.txt')?.text()).toBe('still here');
    await rm(directory, { recursive: true });
  });

  it('fails the download when a file disappears', async () => {
    const missing = join(tmpdir(), `drop-missing-${crypto.randomUUID()}`);
    const content = buildTarStream([
      { path: 'missing.txt', blob: Bun.file(missing).slice(0, 10) },
    ], 'missing');

    expect(readAll(content.body())).rejects.toThrow();
  });
});
