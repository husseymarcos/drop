import type { DropContent } from '../drop.ts';
import { mapWithLimit } from './map-with-limit.ts';

export type TarEntry = {
  path: string;
  blob: Blob;
};

type SizedEntry = TarEntry & { size: number };

const BLOCK = 512;
const USTAR_PATH_BYTES = 100;
const BATCH_BYTES = 512 * 1024;
const CONCURRENT_READS = 16;
const ASCII_ZERO = 0x30;
const encoder = new TextEncoder();
const USTAR_MAGIC = encoder.encode('ustar\u000000');

export function buildTarStream(entries: TarEntry[], name: string): DropContent {
  const modifiedAt = Math.floor(Date.now() / 1000);
  const sizedEntries = entries.map(({ path, blob }) => ({ path, blob, size: blob.size }));

  return {
    fileName: `${name}.tar`,
    mimeType: 'application/x-tar',
    size: sizedEntries.reduce((total, entry) => total + archivedSize(entry), 2 * BLOCK),
    body: () => toStream(tarChunks(sizedEntries, modifiedAt)),
  };
}

async function* tarChunks(
  entries: SizedEntry[],
  modifiedAt: number,
): AsyncGenerator<Uint8Array> {
  let batch: SizedEntry[] = [];
  let batchSize = 0;

  for (const entry of entries) {
    const size = archivedSize(entry);

    if (batch.length > 0 && batchSize + size > BATCH_BYTES) {
      yield await packEntries(batch, batchSize, modifiedAt);
      batch = [];
      batchSize = 0;
    }

    if (size <= BATCH_BYTES) {
      batch.push(entry);
      batchSize += size;
    }
    else {
      yield* streamEntry(entry, modifiedAt);
    }
  }

  if (batch.length > 0) yield await packEntries(batch, batchSize, modifiedAt);
  yield new Uint8Array(2 * BLOCK);
}

async function packEntries(
  entries: SizedEntry[],
  size: number,
  modifiedAt: number,
): Promise<Uint8Array> {
  const packed = new Uint8Array(size);
  let offset = 0;
  const placements = entries.map((entry) => {
    const header = headerBlocks(entry, modifiedAt);
    packed.set(header, offset);
    const contentOffset = offset + header.length;
    offset = contentOffset + padded(entry.size);
    return { blob: entry.blob, contentOffset };
  });

  await mapWithLimit(placements, CONCURRENT_READS, async ({ blob, contentOffset }) => {
    packed.set(new Uint8Array(await blob.arrayBuffer()), contentOffset);
  });
  return packed;
}

async function* streamEntry(entry: SizedEntry, modifiedAt: number): AsyncGenerator<Uint8Array> {
  yield headerBlocks(entry, modifiedAt);
  yield* entry.blob.stream();
  const padding = padded(entry.size) - entry.size;
  if (padding > 0) yield new Uint8Array(padding);
}

function toStream(chunks: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
}

function archivedSize(entry: SizedEntry): number {
  return headerSize(entry.path) + padded(entry.size);
}

function headerSize(path: string): number {
  return Buffer.byteLength(path) <= USTAR_PATH_BYTES
    ? BLOCK
    : 2 * BLOCK + padded(paxRecord('path', path).length);
}

function headerBlocks(entry: SizedEntry, modifiedAt: number): Uint8Array {
  const pathBytes = encoder.encode(entry.path);
  if (pathBytes.length <= USTAR_PATH_BYTES) {
    return ustarHeader(pathBytes, entry.size, '0', modifiedAt);
  }

  const record = paxRecord('path', entry.path);
  const paxHeader = ustarHeader(encoder.encode('././@PaxHeader'), record.length, 'x', modifiedAt);
  const paxBody = new Uint8Array(padded(record.length));
  paxBody.set(record);
  const truncatedPath = pathBytes.slice(0, USTAR_PATH_BYTES);
  const fileHeader = ustarHeader(truncatedPath, entry.size, '0', modifiedAt);
  return concat([paxHeader, paxBody, fileHeader]);
}

function ustarHeader(
  name: Uint8Array,
  size: number,
  type: string,
  modifiedAt: number,
): Uint8Array {
  const header = new Uint8Array(BLOCK);
  header.set(name.slice(0, USTAR_PATH_BYTES), 0);
  writeOctal(header, 100, 8, 0o644);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, modifiedAt);
  header.fill(0x20, 148, 156);
  header[156] = type.charCodeAt(0);
  header.set(USTAR_MAGIC, 257);

  let checksum = 0;
  for (let index = 0; index < BLOCK; index++) checksum += header[index]!;
  writeOctal(header, 148, 7, checksum);
  header[155] = 0x20;
  return header;
}

function writeOctal(target: Uint8Array, offset: number, width: number, value: number): void {
  let remaining = value;
  for (let index = offset + width - 2; index >= offset; index--) {
    target[index] = ASCII_ZERO + (remaining % 8);
    remaining = Math.floor(remaining / 8);
  }
  target[offset + width - 1] = 0;
}

function paxRecord(key: string, value: string): Uint8Array {
  const body = encoder.encode(` ${key}=${value}\n`).length;
  let length = body + 1;
  while (String(length).length + body !== length) {
    length = String(length).length + body;
  }
  return encoder.encode(`${length} ${key}=${value}\n`);
}

function padded(size: number): number {
  return Math.ceil(size / BLOCK) * BLOCK;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
