// Where an uploaded import file waits until the import ends: gzipped pieces in MongoDB
// (ImportFileChunk). Any instance can read it, and a restart doesn't lose it.
import { createReadStream } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { Types } from 'mongoose';
import { withoutTenantScope } from '../../db/tenantContext.js';
import { logger } from '../../utils/logger.js';
import { Import, ImportFileChunk } from './import.model.js';

const CHUNK_BYTES = 512 * 1024;
const HOUR_MS = 3_600_000;

const pack = promisify(gzip);
const unpack = promisify(gunzip);

/** Copies the file into MongoDB, piece by piece. Returns how many pieces it took. */
export async function saveFile(importId: Types.ObjectId, path: string): Promise<number> {
  let seq = 0;
  const source = createReadStream(path, { highWaterMark: CHUNK_BYTES });
  for await (const piece of source as AsyncIterable<Buffer>) {
    await ImportFileChunk.create({ importId, seq, data: await pack(piece) });
    seq += 1;
  }
  return seq;
}

/** Streams the stored file, one piece in memory at a time. Fails if a piece is missing. */
export function openFile(imp: {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  fileChunks: number;
}): Readable {
  async function* pieces() {
    for (let seq = 0; seq < imp.fileChunks; seq += 1) {
      // The native driver, with the tenant given explicitly: the stream reads ahead while a
      // batch runs, and must never join that batch's transaction.
      const chunk = await ImportFileChunk.collection.findOne({
        tenantId: imp.tenantId,
        importId: imp._id,
        seq,
      });
      const data: unknown = chunk?.data;
      if (data === undefined) throw new Error('A piece of the import file is missing');
      const packed = data instanceof Uint8Array ? data : (data as { buffer: Buffer }).buffer;
      // A piece never unpacks to more than was packed, whatever the database holds.
      yield await unpack(packed, { maxOutputLength: CHUNK_BYTES });
    }
  }
  return Readable.from(pieces(), { objectMode: false });
}

/** Deletes the stored file (inside the caller's tenant scope, and transaction if any). */
export async function deleteFile(importId: Types.ObjectId): Promise<void> {
  await ImportFileChunk.deleteMany({ importId });
}

/** Deletes a file from this server's disk; a failure is only logged. */
export async function removeFromDisk(path: string | null | undefined): Promise<void> {
  if (!path) return;
  try {
    await rm(path, { force: true });
  } catch (error) {
    logger.warn('Could not delete an import file', {
      errorName: error instanceof Error ? error.name : typeof error,
    });
  }
}

/**
 * Hourly: files whose import no longer needs them (it ended, or was never created because the
 * upload broke off). Never touches one that waits, is queued or is being processed, nor one
 * uploaded in the last hour, whose import may not exist yet.
 */
export async function deleteUnusedFiles(now = new Date()): Promise<number> {
  return withoutTenantScope('import file cleanup', async () => {
    // An import's id is made when its upload begins, so the id tells the age. Asking by id
    // reads only the index, never the files themselves.
    const before = Types.ObjectId.createFromTime(Math.floor((now.getTime() - HOUR_MS) / 1000));
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- mongoose typings
    const ids = await ImportFileChunk.distinct('importId', { importId: { $lt: before } });
    if (ids.length === 0) return 0;
    const needed = await Import.find({
      _id: { $in: ids },
      status: { $in: ['uploaded', 'queued', 'processing'] },
    }).select('_id');
    const keep = new Set(needed.map((i) => i.id));
    const unused = ids.filter((id) => !keep.has(id.toString()));
    if (unused.length > 0) await ImportFileChunk.deleteMany({ importId: { $in: unused } });
    return unused.length;
  });
}

/**
 * Hourly: uploads left on this server's disk by a request that was cut off (they are normally
 * deleted within the request). Only files this module names itself, and only after a day.
 */
export async function deleteStrayUploads(uploadDir: string, now = new Date()): Promise<number> {
  let removed = 0;
  for (const name of await readdir(uploadDir).catch(() => [])) {
    if (!/^[0-9a-f]{32}\.csv$/.test(name)) continue;
    const path = join(uploadDir, name);
    const info = await stat(path).catch(() => null);
    if (info === null || now.getTime() - info.mtimeMs < 24 * HOUR_MS) continue;
    await removeFromDisk(path);
    removed += 1;
  }
  return removed;
}
