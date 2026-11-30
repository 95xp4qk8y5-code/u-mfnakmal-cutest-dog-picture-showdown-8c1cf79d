import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_ARTIFACT_BYTES = 1_048_576;
const MAX_CANVAS_PX = 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_TRAILER = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

function parseJpegCanvas(raw: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset + 4 <= raw.length) {
    if (raw[offset] !== 0xff) {
      throw new Error(`Unexpected JPEG byte at offset ${offset}`);
    }
    const marker = raw[offset + 1]!;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    const segLength = raw.readUInt16BE(offset + 2);
    if (segLength < 2 || offset + 2 + segLength > raw.length) {
      throw new Error('Truncated JPEG marker segment');
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (offset + 9 > raw.length) {
        throw new Error('Truncated JPEG SOF frame header');
      }
      return {
        height: raw.readUInt16BE(offset + 5),
        width: raw.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + segLength;
  }
  throw new Error('JPEG SOF dimensions not found');
}

function verifyDogArtifact(raw: Buffer): { kind: 'png' | 'jpeg'; width: number; height: number } {
  if (raw.length === 0 || raw.length > MAX_ARTIFACT_BYTES) {
    throw new Error(`Dog portrait size ${raw.length} bytes exceeds 1..${MAX_ARTIFACT_BYTES}`);
  }
  if (raw.length >= 8 && raw.subarray(0, 8).equals(PNG_SIGNATURE)) {
    if (raw.length < 33 || raw.subarray(12, 16).toString('ascii') !== 'IHDR') {
      throw new Error('Malformed PNG header');
    }
    if (!raw.subarray(raw.length - 8).equals(PNG_TRAILER)) {
      throw new Error('Missing PNG IEND chunk');
    }
    const width = raw.readUInt32BE(16);
    const height = raw.readUInt32BE(20);
    if (width < 1 || height < 1 || width > MAX_CANVAS_PX || height > MAX_CANVAS_PX) {
      throw new Error(`PNG canvas ${width}x${height} exceeds ${MAX_CANVAS_PX}x${MAX_CANVAS_PX}`);
    }
    return { kind: 'png', width, height };
  }
  if (raw.length >= 16 && raw[0] === 0xff && raw[1] === 0xd8 && raw[2] === 0xff) {
    if (raw[raw.length - 2] !== 0xff || raw[raw.length - 1] !== 0xd9) {
      throw new Error('Missing JPEG EOI marker');
    }
    const { width, height } = parseJpegCanvas(raw);
    if (width < 1 || height < 1 || width > MAX_CANVAS_PX || height > MAX_CANVAS_PX) {
      throw new Error(`JPEG canvas ${width}x${height} exceeds ${MAX_CANVAS_PX}x${MAX_CANVAS_PX}`);
    }
    return { kind: 'jpeg', width, height };
  }
  throw new Error('Bundled dog portrait must be a valid PNG or JPEG');
}

function emitDogPortrait(): void {
  const repoDir = dirname(fileURLToPath(import.meta.url));
  const assetPath = join(repoDir, 'entry.jpg');
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const targetPath = join(outputDir, 'entry.png');

  if (!existsSync(assetPath)) {
    throw new Error(`Bundled dog portrait asset missing at ${assetPath}`);
  }

  const raw = readFileSync(assetPath);
  const info = verifyDogArtifact(raw);
  if (info.width !== 1024 || info.height !== 1024) {
    throw new Error(`Expected exact 1024x1024 dog portrait canvas, got ${info.width}x${info.height}`);
  }

  mkdirSync(outputDir, { recursive: true, mode: 0o755 });
  const tmpPath = join(outputDir, `.entry.png.tmp-${process.pid}`);
  writeFileSync(tmpPath, raw);
  chmodSync(tmpPath, 0o644);
  renameSync(tmpPath, targetPath);

  const written = readFileSync(targetPath);
  if (!written.equals(raw)) {
    throw new Error(`Byte-for-byte output check failed for ${info.kind} at ${targetPath}`);
  }
}

emitDogPortrait();
