import { readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { DropContent } from '../drop.ts';
import { mapWithLimit } from './map-with-limit.ts';
import { buildTarStream } from './tar-stream.ts';

const CONCURRENT_LOOKUPS = 64;

export class FileLoader {
  async load(filePath: string): Promise<DropContent> {
    try {
      const fileStats = await stat(filePath);
      return fileStats.isDirectory()
        ? await this.loadDirectory(filePath)
        : this.loadFile(filePath, fileStats.size);
    }
    catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      throw new Error(`Cannot read ${filePath}: ${err.message}`, { cause: err });
    }
  }

  private loadFile(filePath: string, size: number): DropContent {
    const file = Bun.file(filePath);
    return {
      fileName: basename(filePath),
      mimeType: file.type,
      size,
      body: () => file,
    };
  }

  private async loadDirectory(directoryPath: string): Promise<DropContent> {
    const filePaths = await this.listFiles(directoryPath);
    const entries = await mapWithLimit(filePaths, CONCURRENT_LOOKUPS, async (path) => {
      const fullPath = join(directoryPath, path);
      const { size } = await stat(fullPath);
      return { path, blob: Bun.file(fullPath).slice(0, size) };
    });
    return buildTarStream(entries, basename(directoryPath));
  }

  private async listFiles(rootPath: string): Promise<string[]> {
    const files: string[] = [];
    let pendingDirectories = [''];

    while (pendingDirectories.length > 0) {
      const listings = await mapWithLimit(
        pendingDirectories,
        CONCURRENT_LOOKUPS,
        async (directory) => ({
          directory,
          children: await readdir(join(rootPath, directory), { withFileTypes: true }),
        }),
      );

      pendingDirectories = [];
      for (const { directory, children } of listings) {
        for (const child of children) {
          const path = directory ? `${directory}/${child.name}` : child.name;
          if (child.isDirectory()) pendingDirectories.push(path);
          else if (child.isFile()) files.push(path);
        }
      }
    }

    return files;
  }
}
