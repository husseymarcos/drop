import { describe, expect, it } from 'bun:test';
import { mkdtemp, writeFile, mkdir, rm, symlink } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { FileLoader } from '../../src/core/file-loader.ts';

const createTempDirectoryWithFiles = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'drop-dir-'));

  const nestedDir = join(root, 'nested');
  await mkdir(nestedDir);

  await writeFile(join(root, 'root.txt'), 'root file');
  await writeFile(join(nestedDir, 'nested.txt'), 'nested file');

  return root;
};

describe('FileLoader', () => {
  it('streams a directory recursively as a single archive', async () => {
    const dirPath = await createTempDirectoryWithFiles();

    const content = await new FileLoader().load(dirPath);
    const bytes = new Uint8Array(await new Response(content.body()).arrayBuffer());
    const files = await new Bun.Archive(bytes).files();

    expect(content.fileName).toBe(`${basename(dirPath)}.tar`);
    expect(content.mimeType).toBe('application/x-tar');
    expect(content.size).toBe(bytes.length);
    expect(await files.get('nested/nested.txt')?.text()).toBe('nested file');
  });

  it('includes every file from wide and deep folders, and skips symbolic links', async () => {
    const root = await mkdtemp(join(tmpdir(), 'drop-tree-'));
    const expected: string[] = [];
    for (let folder = 0; folder < 40; folder++) {
      const relative = `d${folder}/inner/deeper`;
      await mkdir(join(root, relative), { recursive: true });
      for (let file = 0; file < 5; file++) {
        await writeFile(join(root, relative, `${file}.txt`), `${folder}-${file}`);
        expected.push(`${relative}/${file}.txt`);
      }
    }
    await symlink(join(root, 'd0'), join(root, 'linked'));

    const content = await new FileLoader().load(root);
    const bytes = new Uint8Array(await new Response(content.body()).arrayBuffer());
    const files = await new Bun.Archive(bytes).files();

    expect([...files.keys()].sort()).toEqual(expected.sort());
    expect(await files.get('d39/inner/deeper/4.txt')?.text()).toBe('39-4');
    await rm(root, { recursive: true });
  });

  it('serves a single file from disk without reading it up front', async () => {
    const dirPath = await createTempDirectoryWithFiles();
    const filePath = join(dirPath, 'root.txt');

    const content = await new FileLoader().load(filePath);

    expect(content.fileName).toBe('root.txt');
    expect(content.size).toBe(9);
    expect(content.body()).toBeInstanceOf(Blob);
    expect(await new Response(content.body()).text()).toBe('root file');
  });
});
