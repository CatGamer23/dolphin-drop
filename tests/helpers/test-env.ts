import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import sharp from "sharp";

/**
 * Pre-existing `DOLPHIN_DATA_DIR` environment override inspected during test initialization.
 */
const existingDir = process.env.DOLPHIN_DATA_DIR;

/**
 * Isolated ephemeral temporary directory used for SQLite and upload storage during `bun test`.
 */
export const TEST_DATA_DIR =
    existingDir && existingDir.includes("dolphin-drop-test-")
        ? existingDir
        : mkdtempSync(join(tmpdir(), "dolphin-drop-test-"));

process.env.DOLPHIN_DATA_DIR = TEST_DATA_DIR;
process.env.ADMIN_PASSWORD = "test-admin-password-123";
process.env.CLAIM_DELETE_DELAY_HOURS = "24";
process.env.TRUST_PROXY = "false";

/**
 * Guards against registering duplicate exit cleanup handlers across test module imports.
 */
let cleanupRegistered = false;
if (!cleanupRegistered) {
    cleanupRegistered = true;
    process.on("exit", () => {
        try {
            rmSync(TEST_DATA_DIR, {recursive: true, force: true});
        } catch {
            // Ignore cleanup errors on exit
        }
    });
}

/**
 * Generates a synthetic solid-color JPEG, PNG, or WebP byte buffer for image and API tests.
 *
 * @param format - Output image encoding format.
 * @param width - Image width in pixels.
 * @param height - Image height in pixels.
 * @param color - RGB fill color components.
 * @returns Raw encoded image bytes.
 */
export async function makeTestImage(
    format: "jpeg" | "png" | "webp",
    width = 120,
    height = 90,
    color = {r: 0, g: 104, b: 56},
): Promise<Uint8Array<ArrayBuffer>> {
    const base = sharp({
        create: {
            width,
            height,
            channels: 3,
            background: color,
        },
    });

    if (format === "png") {
        return Uint8Array.from(await base.png().toBuffer());
    }
    if (format === "webp") {
        return Uint8Array.from(await base.webp().toBuffer());
    }
    return Uint8Array.from(await base.jpeg({quality: 85}).toBuffer());
}
