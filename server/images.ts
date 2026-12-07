import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { STORAGE_DIR } from "./db";

export const UPLOAD_DIR = join(STORAGE_DIR, "uploads");
mkdirSync(UPLOAD_DIR, { recursive: true });

const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024;
const TARGET_MAX_BYTES = Number(process.env.TARGET_MAX_MB || 12) * 1024 * 1024;
const START_MAX_DIM = Number(process.env.MAX_IMAGE_DIM || 2400);

function hasValidImageMagic(bytes: Uint8Array): boolean {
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
  if (!hasValidImageMagic(rawBytes)) {
    throw new Error("Only valid JPEG, PNG, and WebP images are allowed");
  }

  let maxDim = START_MAX_DIM;
  let quality = 82;
  let outputBuffer = await sharp(rawBytes)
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

    outputBuffer = await sharp(rawBytes)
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

  const filename = `${crypto.randomUUID()}.jpg`;
  await Bun.write(join(UPLOAD_DIR, filename), outputBuffer);
  return filename;
}
