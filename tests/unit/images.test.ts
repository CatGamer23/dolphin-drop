import "../helpers/test-env";
import {afterAll, describe, expect, test} from "bun:test";
import {join} from "node:path";
import sharp from "sharp";
import {MAX_UPLOAD_BYTES, START_MAX_DIM, TARGET_MAX_BYTES, THUMB_MAX_DIM,} from "../../src/server/config";
import {
    deleteStoredImage,
    ensureThumbnail,
    hasValidImageMagic,
    resolveSafeStoragePath,
    sanitizeImageName,
    saveCompressedImage,
    saveImageBuffer,
    THUMB_DIR,
    UPLOAD_DIR,
} from "../../src/server/images";
import {makeTestImage} from "../helpers/test-env";

/**
 * Filenames generated during image unit tests, tracked for `afterAll` cleanup.
 */
const createdFiles: string[] = [];

afterAll(async () => {
    await Promise.all(createdFiles.map((f) => deleteStoredImage(f)));
});

describe("image validation, compression, thumbnails, and path safety", () => {
    test("validates JPEG, PNG, and WebP magic bytes and rejects non-images", async () => {
        const jpeg = await makeTestImage("jpeg");
        const png = await makeTestImage("png");
        const webp = await makeTestImage("webp");

        expect(hasValidImageMagic(jpeg)).toBe(true);
        expect(hasValidImageMagic(png)).toBe(true);
        expect(hasValidImageMagic(webp)).toBe(true);

        expect(hasValidImageMagic(new TextEncoder().encode("<svg></svg>"))).toBe(
            false,
        );
        expect(
            hasValidImageMagic(new TextEncoder().encode("<html lang=\"en\">hi</html>")),
        ).toBe(false);
        expect(hasValidImageMagic(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBe(
            false,
        ); // %PDF
        expect(hasValidImageMagic(new Uint8Array([0xff, 0xd8]))).toBe(false);
        expect(hasValidImageMagic(new Uint8Array(0))).toBe(false);
        expect(hasValidImageMagic(new Uint8Array([0x89, 0x50, 0x4e]))).toBe(false);
        // RIFF....WAVE is not WebP, and 11-byte RIFF is truncated
        expect(
            hasValidImageMagic(new TextEncoder().encode("RIFF1234WAVE")),
        ).toBe(false);
        expect(
            hasValidImageMagic(new TextEncoder().encode("RIFF1234WEB")),
        ).toBe(false);
    });

    test("rejects path traversal and unsafe filenames", () => {
        expect(sanitizeImageName("valid-uuid_123.jpg")).toBe("valid-uuid_123.jpg");
        expect(sanitizeImageName("  trimmed_name-1.jpg  ")).toBe("trimmed_name-1.jpg");
        expect(sanitizeImageName(`${"a".repeat(128)}.jpg`)).toBe(
            `${"a".repeat(128)}.jpg`,
        );
        expect(sanitizeImageName(`${"a".repeat(129)}.jpg`)).toBe("");
        expect(sanitizeImageName("UPPERCASE.JPG")).toBe("");
        expect(sanitizeImageName("has space.jpg")).toBe("");
        expect(sanitizeImageName("sub\\file.jpg")).toBe("");
        expect(sanitizeImageName("..")).toBe("");
        expect(sanitizeImageName("../secret.jpg")).toBe("");
        expect(sanitizeImageName("sub/file.jpg")).toBe("");
        expect(sanitizeImageName(".hidden.jpg")).toBe("");
        expect(sanitizeImageName("image.png")).toBe("");
        expect(sanitizeImageName("image.svg")).toBe("");
        expect(sanitizeImageName("")).toBe("");

        expect(resolveSafeStoragePath(UPLOAD_DIR, "..")).toBeNull();
        expect(resolveSafeStoragePath(UPLOAD_DIR, "../../etc/passwd")).toBeNull();
        expect(resolveSafeStoragePath(UPLOAD_DIR, "")).toBeNull();
        expect(resolveSafeStoragePath(UPLOAD_DIR, "safe-123.jpg")).toBe(
            join(UPLOAD_DIR, "safe-123.jpg"),
        );
    });

    test("compresses PNG/WebP/JPEG to JPEG + thumbnail and strips EXIF metadata", async () => {
        const withExif = await sharp({
            create: {
                width: 900,
                height: 700,
                channels: 3,
                background: {r: 20, g: 80, b: 140},
            },
        })
            .withMetadata({exif: {IFD0: {Make: "SecretCameraModel"}}})
            .jpeg()
            .toBuffer();

        const savedName = await saveImageBuffer(new Uint8Array(withExif));
        createdFiles.push(savedName);

        expect(savedName.endsWith(".jpg")).toBe(true);
        const fullFile = Bun.file(join(UPLOAD_DIR, savedName));
        const thumbFile = Bun.file(join(THUMB_DIR, savedName));
        expect(await fullFile.exists()).toBe(true);
        expect(await thumbFile.exists()).toBe(true);

        const outMeta = await sharp(await fullFile.arrayBuffer()).metadata();
        expect(outMeta.format).toBe("jpeg");
        expect(outMeta.exif).toBeUndefined();

        const thumbMeta = await sharp(await thumbFile.arrayBuffer()).metadata();
        expect(thumbMeta.width).toBeLessThanOrEqual(640);
        expect(thumbMeta.height).toBeLessThanOrEqual(640);
    });

    test("saveCompressedImage rejects empty or invalid uploads", async () => {
        const emptyFile = new File([], "empty.jpg", {type: "image/jpeg"});
        expect(saveCompressedImage(emptyFile)).rejects.toThrow("empty");

        const fakeSvg = new File(
            ["<svg><script>alert(1)</script></svg>"],
            "evil.jpg",
            {
                type: "image/jpeg",
            },
        );
        expect(saveCompressedImage(fakeSvg)).rejects.toThrow(
            "valid JPEG, PNG, and WebP",
        );

        const oversizedFile = new File([new Uint8Array(64)], "huge.jpg", {
            type: "image/jpeg",
        });
        Object.defineProperty(oversizedFile, "size", {
            value: MAX_UPLOAD_BYTES + 1,
        });
        expect(saveCompressedImage(oversizedFile)).rejects.toThrow("50 MB limit");
    });

    test("accepts large >15 MB high-res upload and resizes & compresses it well under 15 MB", async () => {
        const width = 2800;
        const height = 2100;
        const raw = Buffer.allocUnsafe(width * height * 3);
        for (let i = 0; i < raw.length; i += 3) {
            raw[i] = (i * 13) & 0xff;
            raw[i + 1] = (i * 29) & 0xff;
            raw[i + 2] = (i * 47) & 0xff;
        }
        const largePng = await sharp(raw, {
            raw: {width, height, channels: 3},
        })
            .png({compressionLevel: 0})
            .toBuffer();

        expect(largePng.byteLength).toBeGreaterThan(15 * 1024 * 1024);
        expect(largePng.byteLength).toBeLessThan(MAX_UPLOAD_BYTES);

        const largeFile = new File([new Uint8Array(largePng)], "large-photo.png", {
            type: "image/png",
        });
        const savedName = await saveCompressedImage(largeFile);
        createdFiles.push(savedName);

        const fullFile = Bun.file(join(UPLOAD_DIR, savedName));
        const thumbFile = Bun.file(join(THUMB_DIR, savedName));
        expect(await fullFile.exists()).toBe(true);
        expect(await thumbFile.exists()).toBe(true);
        expect(fullFile.size).toBeLessThanOrEqual(TARGET_MAX_BYTES);
        expect(fullFile.size).toBeLessThan(15 * 1024 * 1024);

        const fullMeta = await sharp(await fullFile.arrayBuffer()).metadata();
        expect(fullMeta.format).toBe("jpeg");
        expect(fullMeta.width).toBeLessThanOrEqual(START_MAX_DIM);
        expect(fullMeta.height).toBeLessThanOrEqual(START_MAX_DIM);

        const thumbMeta = await sharp(await thumbFile.arrayBuffer()).metadata();
        expect(thumbMeta.width).toBeLessThanOrEqual(THUMB_MAX_DIM);
        expect(thumbMeta.height).toBeLessThanOrEqual(THUMB_MAX_DIM);
    });

    test("ensureThumbnail lazily builds missing thumbnails and deduplicates concurrent calls", async () => {
        const bytes = await makeTestImage("png", 1000, 750);
        const name = `legacy-${crypto.randomUUID()}.jpg`;
        createdFiles.push(name);
        await Bun.write(join(UPLOAD_DIR, name), bytes);

        expect(await Bun.file(join(THUMB_DIR, name)).exists()).toBe(false);

        const [p1, p2] = await Promise.all([
            ensureThumbnail(name),
            ensureThumbnail(name),
        ]);
        expect(p1).toBe(join(THUMB_DIR, name));
        expect(p2).toBe(join(THUMB_DIR, name));
        expect(await Bun.file(join(THUMB_DIR, name)).exists()).toBe(true);

        expect(await ensureThumbnail("nonexistent-file.jpg")).toBeNull();
        expect(await ensureThumbnail("../escape.jpg")).toBeNull();
    });

    test("deleteStoredImage deletes both full image and thumbnail cleanly", async () => {
        const bytes = await makeTestImage("webp", 300, 200);
        const name = await saveImageBuffer(bytes);
        expect(await Bun.file(join(UPLOAD_DIR, name)).exists()).toBe(true);
        expect(await Bun.file(join(THUMB_DIR, name)).exists()).toBe(true);

        await deleteStoredImage(name);
        expect(await Bun.file(join(UPLOAD_DIR, name)).exists()).toBe(false);
        expect(await Bun.file(join(THUMB_DIR, name)).exists()).toBe(false);

        // Idempotent when already deleted
        await deleteStoredImage(name);
        // Invalid filenames are safe no-ops
        await deleteStoredImage("../outside.jpg");
    });

    test("saveImageBuffer rejects unsafe output names, preserves small dimensions, and normalizes EXIF orientation", async () => {
        const smallBytes = await makeTestImage("png", 120, 90);
        let invalidNameErr: unknown;
        try {
            await saveImageBuffer(smallBytes, "../evil.jpg");
        } catch (err) {
            invalidNameErr = err;
        }
        expect((invalidNameErr as Error)?.message).toContain(
            "Invalid output image filename",
        );

        const savedSmall = await saveImageBuffer(smallBytes);
        createdFiles.push(savedSmall);
        const smallMeta = await sharp(
            await Bun.file(join(UPLOAD_DIR, savedSmall)).arrayBuffer(),
        ).metadata();
        expect(smallMeta.width).toBe(120);
        expect(smallMeta.height).toBe(90);

        // 160x80 image tagged with EXIF orientation 6 (90 deg CW) becomes 80x160 after auto-rotation
        const rotatedBytes = await sharp({
            create: {
                width: 160,
                height: 80,
                channels: 3,
                background: {r: 10, g: 120, b: 80},
            },
        })
            .withMetadata({orientation: 6})
            .jpeg()
            .toBuffer();

        const savedRotated = await saveImageBuffer(new Uint8Array(rotatedBytes));
        createdFiles.push(savedRotated);
        const rotMeta = await sharp(
            await Bun.file(join(UPLOAD_DIR, savedRotated)).arrayBuffer(),
        ).metadata();
        expect(rotMeta.width).toBe(80);
        expect(rotMeta.height).toBe(160);
    });

    test("ensureThumbnail returns null cleanly for corrupt source files and deduplicates missing files", async () => {
        const corruptName = `corrupt-${crypto.randomUUID()}.jpg`;
        createdFiles.push(corruptName);
        await Bun.write(join(UPLOAD_DIR, corruptName), "not valid image bytes");

        expect(await ensureThumbnail(corruptName)).toBeNull();

        const missingName = `missing-${crypto.randomUUID()}.jpg`;
        const [m1, m2] = await Promise.all([
            ensureThumbnail(missingName),
            ensureThumbnail(missingName),
        ]);
        expect(m1).toBeNull();
        expect(m2).toBeNull();
    });
});
