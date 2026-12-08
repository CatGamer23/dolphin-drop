import {mkdirSync} from "node:fs";
import {unlink} from "node:fs/promises";
import {cpus} from "node:os";
import {resolve, sep} from "node:path";
import sharp from "sharp";
import {
    IMAGE_QUALITY,
    MAX_UPLOAD_BYTES,
    START_MAX_DIM,
    TARGET_MAX_BYTES,
    THUMB_DIR,
    THUMB_MAX_DIM,
    THUMB_QUALITY,
    UPLOAD_CONCURRENCY,
    UPLOAD_DIR,
} from "./config";

export {THUMB_DIR, UPLOAD_DIR};

mkdirSync(UPLOAD_DIR, {recursive: true});
mkdirSync(THUMB_DIR, {recursive: true});

sharp.concurrency(Math.max(1, Math.floor(cpus().length / UPLOAD_CONCURRENCY)));

/**
 * Maximum input pixel count accepted by `sharp` to prevent decompression bombs.
 */
const MAX_INPUT_PIXELS = 64_000_000;

/**
 * Strict allowlist pattern for stored `.jpg` filenames (1–128 URL-safe characters).
 */
const SAFE_JPG_NAME = /^[a-zA-Z0-9_-]{1,128}\.jpg$/;

/**
 * In-flight thumbnail generation promises keyed by sanitized filename to deduplicate concurrent work.
 */
const pendingThumbs = new Map<string, Promise<string | null>>();

/**
 * Validates and trims an image filename against {@link SAFE_JPG_NAME}.
 *
 * @param name - Raw filename candidate.
 * @returns The trimmed safe `.jpg` filename, or an empty string if invalid.
 */
export function sanitizeImageName(name: string): string {
    const trimmed = name.trim();
    return SAFE_JPG_NAME.test(trimmed) ? trimmed : "";
}

/**
 * Resolves a sanitized filename inside `baseDir` while guarding against path traversal.
 *
 * @param baseDir - Absolute base storage directory.
 * @param filename - Unsanitized filename candidate.
 * @returns Resolved absolute path within `baseDir`, or `null` if invalid or outside `baseDir`.
 */
export function resolveSafeStoragePath(
    baseDir: string,
    filename: string,
): string | null {
    const safeName = sanitizeImageName(filename);
    if (!safeName) return null;
    const target = resolve(baseDir, safeName);
    return target.startsWith(baseDir + sep) ? target : null;
}

/**
 * Resolves both full-image and thumbnail paths for a sanitized JPEG filename.
 *
 * @param filename - Unsanitized filename candidate.
 * @returns Object containing `safeName`, `uploadPath`, and `thumbPath`, or `null` if unsafe.
 */
function resolveImagePaths(filename: string): {
    /** Sanitized JPEG filename. */
    safeName: string;
    /** Absolute path inside {@link UPLOAD_DIR}. */
    uploadPath: string;
    /** Absolute path inside {@link THUMB_DIR}. */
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

/**
 * Inspects leading magic bytes to verify JPEG, PNG, or WebP file signatures.
 *
 * @param bytes - Raw file byte buffer.
 * @returns `true` if `bytes` begins with valid JPEG, PNG, or WebP magic bytes.
 */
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

/**
 * Decodes, optionally auto-rotates, resizes, and encodes an input image to a metadata-free JPEG buffer.
 *
 * @remarks
 * Sharp strips EXIF/GPS metadata by default unless `withMetadata()` is called.
 *
 * @param input - Raw encoded image bytes or source file path.
 * @param maxDim - Maximum width and height in pixels (`fit: "inside"` without upscaling).
 * @param quality - MozJPEG quality factor (`1..100`).
 * @param autoRotate - Whether to apply EXIF orientation normalization before resizing.
 * @returns Encoded JPEG buffer.
 */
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

/**
 * Encodes an already-decoded raw pixel buffer into a bounded JPEG buffer.
 *
 * @param data - Raw interleaved pixel buffer.
 * @param info - Dimensions and channel count of `data`.
 * @param maxDim - Maximum pixel dimension along either axis.
 * @param quality - MozJPEG quality factor.
 * @returns Encoded JPEG buffer.
 */
function encodeRawToJpeg(
    data: Buffer,
    info: {
        /** Decoded pixel width. */
        width: number;
        /** Decoded pixel height. */
        height: number;
        /** Color channel count (`1..4`). */
        channels: 1 | 2 | 3 | 4;
    },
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

/**
 * Validates, normalizes, compresses, and persists an image buffer and its thumbnail to disk.
 *
 * @remarks
 * Strips EXIF/GPS metadata, normalizes orientation and sRGB colorspace, removes alpha,
 * encodes starting at {@link IMAGE_QUALITY} (and thumbnails at {@link THUMB_QUALITY}),
 * and iteratively lowers quality/dimensions if the encoded JPEG exceeds {@link TARGET_MAX_BYTES}.
 *
 * @param rawBytes - Raw uploaded JPEG, PNG, or WebP bytes.
 * @param filename - Optional safe `.jpg` target filename (defaults to a random UUID `.jpg`).
 * @returns The sanitized `.jpg` filename written under {@link UPLOAD_DIR} and {@link THUMB_DIR}.
 * @throws {@link Error}
 * Thrown when magic bytes are invalid or `filename` fails sanitization.
 */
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
    let quality = IMAGE_QUALITY;
    const [initialOutput, thumbBuffer] = await Promise.all([
        encodeRawToJpeg(normalized.data, rawInfo, maxDim, quality),
        encodeRawToJpeg(normalized.data, rawInfo, THUMB_MAX_DIM, THUMB_QUALITY),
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

/**
 * Validates size limits on an uploaded `File` and persists its compressed JPEG and thumbnail.
 *
 * @param file - Multipart `File` object from a form upload.
 * @returns The generated `.jpg` filename saved on disk.
 * @throws {@link Error}
 * Thrown if the file is empty, exceeds {@link MAX_UPLOAD_BYTES}, or fails validation.
 */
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

/**
 * Ensures a thumbnail exists on disk for a stored upload, lazily generating and deduplicating work.
 *
 * @remarks
 * Renders missing thumbnails bounded by {@link THUMB_MAX_DIM} at MozJPEG quality {@link THUMB_QUALITY}.
 *
 * @param filename - Unsanitized image filename requested from `/thumbs/:file`.
 * @returns Absolute path to the JPEG thumbnail, or `null` if invalid, missing, or corrupt.
 */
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
            const thumbBuffer = await renderJpeg(
                paths.uploadPath,
                THUMB_MAX_DIM,
                THUMB_QUALITY,
            );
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

/**
 * Deletes both the full-size image and its thumbnail from disk for a safe filename.
 *
 * @param filename - Stored image filename to remove; invalid names or missing files are ignored.
 */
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
