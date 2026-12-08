import {mkdirSync} from "node:fs";
import {unlink} from "node:fs/promises";
import {cpus} from "node:os";
import {resolve, sep} from "node:path";
import sharp from "sharp";
import {
    MAX_UPLOAD_BYTES,
    START_MAX_DIM,
    TARGET_MAX_BYTES,
    THUMB_DIR,
    THUMB_MAX_DIM,
    UPLOAD_CONCURRENCY,
    UPLOAD_DIR,
} from "./config";

export {THUMB_DIR, UPLOAD_DIR};

mkdirSync(UPLOAD_DIR, {recursive: true});
mkdirSync(THUMB_DIR, {recursive: true});

sharp.concurrency(Math.max(1, Math.floor(cpus().length / UPLOAD_CONCURRENCY)));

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

function resolveImagePaths(filename: string): {
    safeName: string;
    uploadPath: string;
    thumbPath: string;
} | null {
    const safeName = sanitizeImageName(filename);
    if (!safeName) return null;
    const uploadPath = resolve(UPLOAD_DIR, safeName);
    const thumbPath = resolve(THUMB_DIR, safeName);
    if (
        !uploadPath.startsWith(UPLOAD_DIR + sep) ||
        !thumbPath.startsWith(THUMB_DIR + sep)
    ) {
        return null;
    }
    return {safeName, uploadPath, thumbPath};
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
    return (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
    );
}

// Sharp strips EXIF/GPS metadata by default unless withMetadata() is called
function renderJpeg(
    input: Uint8Array | string,
    maxDim: number,
    quality: number,
    autoRotate = true,
): Promise<Buffer> {
    let pipeline = sharp(input, {limitInputPixels: MAX_INPUT_PIXELS});
    if (autoRotate) {
        pipeline = pipeline.rotate();
    }
    return pipeline
        .resize({
            width: maxDim,
            height: maxDim,
            fit: "inside",
            withoutEnlargement: true,
        })
        .jpeg({quality, mozjpeg: true})
        .toBuffer();
}

function encodeRawToJpeg(
    data: Buffer,
    info: { width: number; height: number; channels: 1 | 2 | 3 | 4 },
    maxDim: number,
    quality: number,
): Promise<Buffer> {
    let pipeline = sharp(data, {
        raw: {width: info.width, height: info.height, channels: info.channels},
    });
    if (info.width > maxDim || info.height > maxDim) {
        pipeline = pipeline.resize({
            width: maxDim,
            height: maxDim,
            fit: "inside",
            withoutEnlargement: true,
        });
    }
    return pipeline.jpeg({quality, mozjpeg: true}).toBuffer();
}

export async function saveImageBuffer(
    rawBytes: Uint8Array,
    filename = `${crypto.randomUUID()}.jpg`,
): Promise<string> {
    if (!hasValidImageMagic(rawBytes)) {
        throw new Error("Only valid JPEG, PNG, and WebP images are allowed");
    }

    const paths = resolveImagePaths(filename);
    if (!paths) {
        throw new Error("Invalid output image filename");
    }

    // Decode, EXIF-rotate, and clamp to START_MAX_DIM once so quality/size retries avoid re-decoding rawBytes
    const normalized = await sharp(rawBytes, {limitInputPixels: MAX_INPUT_PIXELS})
        .rotate()
        .resize({
            width: START_MAX_DIM,
            height: START_MAX_DIM,
            fit: "inside",
            withoutEnlargement: true,
        })
        .toColorspace("srgb")
        .removeAlpha()
        .raw()
        .toBuffer({resolveWithObject: true});

    const rawInfo = {
        width: normalized.info.width,
        height: normalized.info.height,
        channels: normalized.info.channels,
    };

    let maxDim = START_MAX_DIM;
    let quality = 82;
    const [initialOutput, thumbBuffer] = await Promise.all([
        encodeRawToJpeg(normalized.data, rawInfo, maxDim, quality),
        encodeRawToJpeg(normalized.data, rawInfo, THUMB_MAX_DIM, 78),
    ]);
    let outputBuffer = initialOutput;

    // Downscale and reduce JPEG quality until under TARGET_MAX_BYTES (default 12 MB)
    for (
        let steps = 0;
        outputBuffer.byteLength > TARGET_MAX_BYTES && steps < 10;
        steps++
    ) {
        if (quality > 45) {
            quality = Math.max(45, quality - 8);
        } else {
            maxDim = Math.max(800, Math.round(maxDim * 0.8));
        }
        outputBuffer = await encodeRawToJpeg(normalized.data, rawInfo, maxDim, quality);
    }

    await Promise.all([
        Bun.write(paths.uploadPath, outputBuffer),
        Bun.write(paths.thumbPath, thumbBuffer),
    ]);
    return paths.safeName;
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
    const paths = resolveImagePaths(filename);
    if (!paths) return null;

    if (await Bun.file(paths.thumbPath).exists()) {
        return paths.thumbPath;
    }

    const inflight = pendingThumbs.get(paths.safeName);
    if (inflight) return inflight;

    const task = (async () => {
        try {
            if (!(await Bun.file(paths.uploadPath).exists())) {
                return null;
            }
            const thumbBuffer = await renderJpeg(paths.uploadPath, THUMB_MAX_DIM, 78);
            await Bun.write(paths.thumbPath, thumbBuffer);
            return paths.thumbPath;
        } catch {
            return null;
        } finally {
            pendingThumbs.delete(paths.safeName);
        }
    })();

    pendingThumbs.set(paths.safeName, task);
    return task;
}

export async function deleteStoredImage(filename: string): Promise<void> {
    const paths = resolveImagePaths(filename);
    if (!paths) return;
    await Promise.all([
        unlink(paths.uploadPath).catch(() => {
        }),
        unlink(paths.thumbPath).catch(() => {
        }),
    ]);
}
