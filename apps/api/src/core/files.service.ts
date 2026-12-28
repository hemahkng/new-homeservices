import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'crypto';
import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { dirname, join, resolve } from 'path';
import { env } from '../config';
import { badRequest } from './errors';

/** What the bytes really are, whatever the file name or header says. */
export function sniff(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf' | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

/**
 * Private file store. Every file is encrypted (AES-256-GCM) before it is written and is only ever read through the API,
 * after a permission check. Development and single-server setups use a folder; swap `write` and `read` for S3 when scaling out.
 */
@Injectable()
export class FilesService {
  private readonly root = resolve(env.storageDir);
  private readonly key = Buffer.from(env.encryptionKey, 'base64');

  async save(folder: string, data: Buffer | undefined, allowPdf: boolean): Promise<{ fileKey: string; mime: string }> {
    const mime = data ? sniff(data) : null;
    if (!data || !mime || (mime === 'application/pdf' && !allowPdf)) {
      throw badRequest('BAD_FILE', allowPdf ? 'Send a photo (JPG, PNG) or a PDF' : 'Send a photo (JPG or PNG)');
    }
    const fileKey = `${folder}/${randomUUID()}`;
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([c.update(data), c.final()]);
    const path = join(this.root, fileKey);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, Buffer.concat([iv, c.getAuthTag(), body]), { mode: 0o600 });
    return { fileKey, mime };
  }

  async remove(fileKey: string): Promise<void> {
    await rm(join(this.root, fileKey), { force: true });
  }

  async read(fileKey: string): Promise<Buffer> {
    const buf = await readFile(join(this.root, fileKey));
    const d = createDecipheriv('aes-256-gcm', this.key, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
  }
}
