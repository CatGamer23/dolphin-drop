import "../helpers/test-env";
import {afterAll, describe, expect, test} from "bun:test";
import {join} from "node:path";
import sharp from "sharp";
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
    });

    test("rejects path traversal and unsafe filenames", () => {
        expect(sanitizeImageName("valid-uuid_123.jpg")).toBe("valid-uuid_123.jpg");
        expect(sanitizeImageName("..")).toBe("");
        expect(sanitizeImageName("../secret.jpg")).toBe("");
        expect(sanitizeImageName("sub/file.jpg")).toBe("");
        expect(sanitizeImageName(".hidden.jpg")).toBe("");
        expect(sanitizeImageName("image.png")).toBe("");
        expect(sanitizeImageName("image.svg")).toBe("");
        expect(sanitizeImageName("")).toBe("");

        expect(resolveSafeStoragePath(UPLOAD_DIR, "..")).toBeNull();
        expect(resolveSafeStoragePath(UPLOAD_DIR, "../../etc/passwd")).toBeNull();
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
    });
});
