import { mkdirSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import sharp from "sharp";
import {
  MAX_UPLOAD_BYTES,
  START_MAX_DIM,
  TARGET_MAX_BYTES,
  THUMB_MAX_DIM,
} from "./config";
import { DATA_DIR } from "./db";

export const UPLOAD_DIR = resolve(join(DATA_DIR, "uploads"));
export const THUMB_DIR = resolve(join(UPLOAD_DIR, "thumbs"));
mkdirSync(UPLOAD_DIR, { recursive: true });
mkdirSync(THUMB_DIR, { recursive: true });

const MAX_INPUT_PIXELS = 64_000_000;
const SAFE_JPG_NAME = /^[a-zA-Z0-9_-]{1,128}\.jpg$/;

const pendingThumbs = new Map<string, Promise<string | null>>();

export function sanitizeImageName(name: string): string {
  const trimmed = name.trim();
  return SAFE_JPG_NAME.test(trimmed) ? trimmed : "";
}

export function resolveSafeStoragePath(
  baseDir: string,
  filename: string,
): string | null {
  const safeName = sanitizeImageName(filename);
  if (!safeName) return null;
  const target = resolve(baseDir, safeName);
  return target.startsWith(baseDir + sep) ? target : null;
}

export function hasValidImageMagic(bytes: Uint8Array): boolean {
  // JPEG: FF D8 FF
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return true;
  }
  // PNG: 89 50 4E 47
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }
  return false;
}

export async function saveImageBuffer(
  rawBytes: Uint8Array,
  filename = `${crypto.randomUUID()}.jpg`,
): Promise<string> {
  if (!hasValidImageMagic(rawBytes)) {
    throw new Error("Only valid JPEG, PNG, and WebP images are allowed");
  }

  const safeName = sanitizeImageName(filename);
  const uploadPath = resolveSafeStoragePath(UPLOAD_DIR, safeName);
  const thumbPath = resolveSafeStoragePath(THUMB_DIR, safeName);
  if (!safeName || !uploadPath || !thumbPath) {
    throw new Error("Invalid output image filename");
  }

  let maxDim = START_MAX_DIM;
  let quality = 82;
  // Sharp strips EXIF/GPS metadata by default unless withMetadata() is called
  let outputBuffer = await sharp(rawBytes, {
    limitInputPixels: MAX_INPUT_PIXELS,
  })
    .rotate()
    .resize({
      width: maxDim,
      height: maxDim,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();

  // Downscale and reduce JPEG quality until under TARGET_MAX_BYTES (default 12 MB)
  let steps = 0;
  while (outputBuffer.byteLength > TARGET_MAX_BYTES && steps < 10) {
    steps += 1;
    if (quality > 45) {
      quality = Math.max(45, quality - 8);
    } else {
      maxDim = Math.max(800, Math.round(maxDim * 0.8));
    }

    outputBuffer = await sharp(rawBytes, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({
        width: maxDim,
        height: maxDim,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
  }

  const thumbBuffer = await sharp(outputBuffer, {
    limitInputPixels: MAX_INPUT_PIXELS,
  })
    .resize({
      width: THUMB_MAX_DIM,
      height: THUMB_MAX_DIM,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 78, mozjpeg: true })
    .toBuffer();

  await Promise.all([
    Bun.write(uploadPath, outputBuffer),
    Bun.write(thumbPath, thumbBuffer),
  ]);
  return safeName;
}

export async function saveCompressedImage(file: File): Promise<string> {
  if (file.size === 0) {
    throw new Error("Uploaded file is empty");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      `File exceeds ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB limit`,
    );
  }

  const rawBytes = new Uint8Array(await file.arrayBuffer());
  return saveImageBuffer(rawBytes);
}

export async function ensureThumbnail(
  filename: string,
): Promise<string | null> {
  const safeName = sanitizeImageName(filename);
  const thumbPath = resolveSafeStoragePath(THUMB_DIR, safeName);
  const fullPath = resolveSafeStoragePath(UPLOAD_DIR, safeName);
  if (!safeName || !thumbPath || !fullPath) return null;

  if (await Bun.file(thumbPath).exists()) {
    return thumbPath;
  }

  const inflight = pendingThumbs.get(safeName);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const fullFile = Bun.file(fullPath);
      if (!(await fullFile.exists())) {
        return null;
      }

      const rawBytes = new Uint8Array(await fullFile.arrayBuffer());
      const thumbBuffer = await sharp(rawBytes, {
        limitInputPixels: MAX_INPUT_PIXELS,
      })
        .rotate()
        .resize({
          width: THUMB_MAX_DIM,
          height: THUMB_MAX_DIM,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality: 78, mozjpeg: true })
        .toBuffer();

      await Bun.write(thumbPath, thumbBuffer);
      return thumbPath;
    } catch {
      return null;
    } finally {
      pendingThumbs.delete(safeName);
    }
  })();

  pendingThumbs.set(safeName, task);
  return task;
}

export async function deleteStoredImage(filename: string): Promise<void> {
  const uploadPath = resolveSafeStoragePath(UPLOAD_DIR, filename);
  const thumbPath = resolveSafeStoragePath(THUMB_DIR, filename);
  await Promise.all([
    uploadPath ? unlink(uploadPath).catch(() => {}) : Promise.resolve(),
    thumbPath ? unlink(thumbPath).catch(() => {}) : Promise.resolve(),
  ]);
}
