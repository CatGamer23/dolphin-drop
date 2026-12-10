import "../helpers/test-env";
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {readdirSync, unlinkSync} from "node:fs";
import {join} from "node:path";
import sharp from "sharp";
import {startServer} from "../../src/server/app";
import {clearLoginFailures} from "../../src/server/auth";
import {db} from "../../src/server/db/connection";
import {insertItem} from "../../src/server/db/mutations";
import {THUMB_DIR, UPLOAD_DIR} from "../../src/server/images";
import {makeTestImage} from "../helpers/test-env";

/**
 * Ephemeral HTTP server instance started for the integration test suite.
 */
let server: ReturnType<typeof startServer>;

/**
 * Base loop-back URL (`http://127.0.0.1:<port>`) pointing to {@link server}.
 */
let baseUrl = "";

beforeAll(() => {
    // noinspection SqlWithoutWhere
    db.run("DELETE FROM items");
    clearLoginFailures("127.0.0.1");
    clearLoginFailures("::ffff:127.0.0.1");
    clearLoginFailures("::1");
    clearLoginFailures("local");
    server = startServer(0);
    baseUrl = `http://127.0.0.1:${server.port}`;
});

afterAll(async () => {
    await server?.stop(true);
    // noinspection SqlWithoutWhere
    db.run("DELETE FROM items");
});

describe("HTTP API, strict security headers, multi-photo CRUD, and auth", () => {
    test("serves HTML/CSS/JS and branding assets with strict security headers", async () => {
        for (const path of [
            "/",
            "/gallery",
            "/favicon.ico",
            "/images/favicon.png",
            "/images/lemoyne-logo.svg",
            "/styles/tokens.css",
            "/styles/layout.css",
            "/styles/cards.css",
            "/styles/modals.css",
            "/styles/gallery.css",
            "/scripts/theme.js",
            "/scripts/api.js",
            "/scripts/carousel.js",
            "/scripts/uploader.js",
            "/scripts/grid.js",
            "/scripts/detail.js",
            "/scripts/app.js",
            "/scripts/gallery.js",
        ]) {
            const res = await fetch(`${baseUrl}${path}`);
            expect(res.status).toBe(200);
            expect(res.headers.get("x-content-type-options")).toBe("nosniff");
            expect(res.headers.get("x-frame-options")).toBe("DENY");
            expect(res.headers.get("referrer-policy")).toBe("no-referrer");
            expect(res.headers.get("cross-origin-opener-policy")).toBe("same-origin");
            expect(res.headers.get("cross-origin-resource-policy")).toBe(
                "same-origin",
            );

            const csp = res.headers.get("content-security-policy") ?? "";
            expect(csp).toContain("default-src 'self'");
            expect(csp).toContain("script-src 'self'");
            expect(csp).toContain("object-src 'none'");
            expect(csp).toContain("frame-ancestors 'none'");
            expect(csp).not.toContain("'unsafe-inline'");
            expect(csp).not.toContain("'unsafe-eval'");
            expect(csp).not.toContain("cdn.jsdelivr.net");
        }
    });

    test("rejects path traversal and malformed IDs", async () => {
        const paths = [
            "/uploads/..%2Flost_and_found.sqlite",
            "/thumbs/..%2Flost_and_found.sqlite",
            "/images/..%2Findex.html",
            "/uploads/..jpg",
            "/uploads/not-a-jpg.png",
            "/thumbs/not-a-jpg.png",
        ];
        for (const p of paths) {
            const res = await fetch(`${baseUrl}${p}`);
            expect(res.status).toBe(404);
        }

        const unauthDel = await fetch(`${baseUrl}/api/items/bad%20id!`, {
            method: "DELETE",
        });
        expect(unauthDel.status).toBe(401);
    });

    test("requires auth for writes, enforces validation/rollback, and supports multi-photo CRUD + logout", async () => {
        const unauthPost = await fetch(`${baseUrl}/api/items`, {method: "POST"});
        expect(unauthPost.status).toBe(401);

        const loginRes = await fetch(`${baseUrl}/api/login`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({password: "test-admin-password-123"}),
        });
        expect(loginRes.status).toBe(200);
        const {token} = (await loginRes.json()) as { token: string };
        expect(token).toBeString();

        // Validation: invalid category is coerced to "Other", oversized description rejected
        const badDescFd = new FormData();
        badDescFd.append("title", "Keys");
        badDescFd.append("location", "Lobby");
        badDescFd.append("description", "x".repeat(1001));
        const tooLongRes = await fetch(`${baseUrl}/api/items`, {
            method: "POST",
            headers: {Authorization: `Bearer ${token}`},
            body: badDescFd,
        });
        expect(tooLongRes.status).toBe(400);

        // Batch rollback: 1 valid image + 1 fake invalid image leaves zero orphan uploads
        const pngBytes = await makeTestImage("png", 160, 120);
        const webpBytes = await makeTestImage("webp", 180, 120);
        const jpgBytes = await makeTestImage("jpeg", 200, 150);

        const rollbackFd = new FormData();
        rollbackFd.append("title", "Rollback Test");
        rollbackFd.append("category", "Electronics");
        rollbackFd.append("location", "Hall");
        rollbackFd.append("description", "Should roll back first photo");
        rollbackFd.append(
            "photos",
            new File([pngBytes], "good.png", {type: "image/png"}),
        );
        rollbackFd.append(
            "photos",
            new File(["not-an-image"], "bad.jpg", {type: "image/jpeg"}),
        );

        const uploadsBeforeRollback = readdirSync(UPLOAD_DIR).sort();
        const thumbsBeforeRollback = readdirSync(THUMB_DIR).sort();

        const rollbackRes = await fetch(`${baseUrl}/api/items`, {
            method: "POST",
            headers: {Authorization: `Bearer ${token}`},
            body: rollbackFd,
        });
        expect(rollbackRes.status).toBe(400);
        expect(readdirSync(UPLOAD_DIR).sort()).toEqual(uploadsBeforeRollback);
        expect(readdirSync(THUMB_DIR).sort()).toEqual(thumbsBeforeRollback);

        // Create valid multi-photo listing (3 images: PNG, WebP, JPEG) with unknown category coerced
        const createFd = new FormData();
        createFd.append("title", "Multi-Angle Backpack");
        createFd.append("category", "NotACategory");
        createFd.append("location", "Coyne Lobby");
        createFd.append("description", "Navy backpack with side pocket");
        createFd.append(
            "photos",
            new File([pngBytes], "front.png", {type: "image/png"}),
        );
        createFd.append(
            "photos",
            new File([webpBytes], "side.webp", {type: "image/webp"}),
        );
        createFd.append(
            "photos",
            new File([jpgBytes], "back.jpg", {type: "image/jpeg"}),
        );

        const createRes = await fetch(`${baseUrl}/api/items`, {
            method: "POST",
            headers: {Authorization: `Bearer ${token}`},
            body: createFd,
        });
        expect(createRes.status).toBe(201);
        const created = (await createRes.json()) as {
            id: string;
            category: string;
            images: string[];
        };
        expect(created.category).toBe("Other");
        expect(created.images.length).toBe(3);

        // Serve full photo & thumbnail
        for (const img of created.images) {
            const fullRes = await fetch(`${baseUrl}/uploads/${img}`);
            expect(fullRes.status).toBe(200);
            expect(fullRes.headers.get("content-type")).toBe("image/jpeg");

            const thumbRes = await fetch(`${baseUrl}/thumbs/${img}`);
            expect(thumbRes.status).toBe(200);
            expect(thumbRes.headers.get("content-type")).toBe("image/jpeg");
        }

        // Append 2 more photos to existing listing
        const appendFd = new FormData();
        appendFd.append(
            "photos",
            new File([pngBytes], "detail1.png", {type: "image/png"}),
        );
        appendFd.append(
            "photos",
            new File([jpgBytes], "detail2.jpg", {type: "image/jpeg"}),
        );
        const appendRes = await fetch(`${baseUrl}/api/items/${created.id}/photos`, {
            method: "POST",
            headers: {Authorization: `Bearer ${token}`},
            body: appendFd,
        });
        expect(appendRes.status).toBe(200);
        const updated = (await appendRes.json()) as { images: string[] };
        expect(updated.images.length).toBe(5);

        // Reject exceeding max 10 photos total
        const tooManyFd = new FormData();
        for (let i = 0; i < 6; i++) {
            tooManyFd.append(
                "photos",
                new File([jpgBytes], `extra-${i}.jpg`, {type: "image/jpeg"}),
            );
        }
        const overCapRes = await fetch(
            `${baseUrl}/api/items/${created.id}/photos`,
            {
                method: "POST",
                headers: {Authorization: `Bearer ${token}`},
                body: tooManyFd,
            },
        );
        expect(overCapRes.status).toBe(400);

        // Query items + stats
        const listRes = await fetch(
            `${baseUrl}/api/items?q=Backpack&page=1&limit=10`,
        ).then((r) => r.json());
        expect(listRes.total).toBe(1);
        expect(listRes.items[0].images.length).toBe(5);

        // Public config, single-item lookup, and session validation
        const cfgRes = await fetch(`${baseUrl}/api/config`).then((r) => r.json());
        expect(cfgRes.categories).toContain("Electronics");
        expect(cfgRes.brandLogoUrl).toBe("/images/lemoyne-logo.svg");
        expect(cfgRes.maxFilesPerItem).toBe(10);
        expect(cfgRes.maxImageDim).toBe(2400);
        expect(cfgRes.claimDeleteDelayHours).toBe(24);

        const singleRes = await fetch(`${baseUrl}/api/items/${created.id}`);
        expect(singleRes.status).toBe(200);
        expect(((await singleRes.json()) as { id: string }).id).toBe(created.id);

        const sessionAnon = await fetch(`${baseUrl}/api/session`).then((r) => r.json());
        expect(sessionAnon.authenticated).toBe(false);
        const sessionAdmin = await fetch(`${baseUrl}/api/session`, {
            headers: {Authorization: `Bearer ${token}`},
        }).then((r) => r.json());
        expect(sessionAdmin.authenticated).toBe(true);

        const statsRes = await fetch(`${baseUrl}/api/stats`).then((r) => r.json());
        expect(statsRes.totalItems).toBe(1);
        expect(statsRes.totalPhotos).toBe(5);

        // Edit fields via PATCH and verify FTS5 search reflects updated title
        const editRes = await fetch(`${baseUrl}/api/items/${created.id}`, {
            method: "PATCH",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                title: "Cobalt Hiking Backpack",
                category: "Bags & Bottles",
                location: "Falcone Library",
                description: "Updated cobalt backpack with tags",
            }),
        });
        expect(editRes.status).toBe(200);
        const edited = (await editRes.json()) as {
            title: string;
            category: string;
            status: string;
            claimed_at: string | null;
        };
        expect(edited.title).toBe("Cobalt Hiking Backpack");
        expect(edited.category).toBe("Bags & Bottles");
        expect(edited.status).toBe("Unclaimed");
        expect(edited.claimed_at).toBeNull();

        const ftsUpdated = await fetch(
            `${baseUrl}/api/items?q=Cobalt&page=1&limit=10`,
        ).then((r) => r.json());
        expect(ftsUpdated.total).toBe(1);

        // Remove a single photo and verify its files are deleted from disk
        const removedPhoto = updated.images[1]!;
        const delPhotoRes = await fetch(
            `${baseUrl}/api/items/${created.id}/photos/${encodeURIComponent(removedPhoto)}`,
            {
                method: "DELETE",
                headers: {Authorization: `Bearer ${token}`},
            },
        );
        expect(delPhotoRes.status).toBe(200);
        const afterPhotoDelete = (await delPhotoRes.json()) as { images: string[] };
        expect(afterPhotoDelete.images.length).toBe(4);
        expect(afterPhotoDelete.images).not.toContain(removedPhoto);
        expect(await Bun.file(join(UPLOAD_DIR, removedPhoto)).exists()).toBe(false);
        expect(await Bun.file(join(THUMB_DIR, removedPhoto)).exists()).toBe(false);

        // Deleting an Unclaimed listing is blocked (409)
        const unclaimedDelRes = await fetch(`${baseUrl}/api/items/${created.id}`, {
            method: "DELETE",
            headers: {Authorization: `Bearer ${token}`},
        });
        expect(unclaimedDelRes.status).toBe(409);

        // Marking Claimed sets claimed_at, and default 24h delay blocks immediate delete (409)
        const claimRes = await fetch(`${baseUrl}/api/items/${created.id}`, {
            method: "PATCH",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({status: "Claimed"}),
        });
        expect(claimRes.status).toBe(200);
        const claimedItem = (await claimRes.json()) as {
            status: string;
            claimed_at: string | null;
        };
        expect(claimedItem.status).toBe("Claimed");
        expect(claimedItem.claimed_at).toBeString();

        const tooSoonDelRes = await fetch(`${baseUrl}/api/items/${created.id}`, {
            method: "DELETE",
            headers: {Authorization: `Bearer ${token}`},
        });
        expect(tooSoonDelRes.status).toBe(409);
        const tooSoonBody = (await tooSoonDelRes.json()) as {
            deleteAvailableAt?: string;
        };
        expect(tooSoonBody.deleteAvailableAt).toBeString();

        // Marking Unclaimed clears claimed_at
        const unclaimRes = await fetch(`${baseUrl}/api/items/${created.id}`, {
            method: "PATCH",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({status: "Unclaimed"}),
        });
        expect(unclaimRes.status).toBe(200);
        expect(((await unclaimRes.json()) as { claimed_at: string | null }).claimed_at).toBeNull();

        // Shared photo safety check: removing a shared photo from one listing preserves it on disk while another uses it
        const sharedImg = afterPhotoDelete.images[0]!;
        const peerId = "shared-peer-item";
        insertItem({
            id: peerId,
            title: "Peer Listing Sharing Photo",
            category: "Other",
            location: "Library",
            description: "Uses the same photo",
            status: "Unclaimed",
            claimed_at: null,
            images: [sharedImg],
            created_at: new Date().toISOString(),
        });

        const delSharedPhotoRes = await fetch(
            `${baseUrl}/api/items/${created.id}/photos/${encodeURIComponent(sharedImg)}`,
            {
                method: "DELETE",
                headers: {Authorization: `Bearer ${token}`},
            },
        );
        expect(delSharedPhotoRes.status).toBe(200);
        // File still exists for peer item
        expect(await Bun.file(join(UPLOAD_DIR, sharedImg)).exists()).toBe(true);
        expect(await Bun.file(join(THUMB_DIR, sharedImg)).exists()).toBe(true);
        expect((await fetch(`${baseUrl}/uploads/${sharedImg}`)).status).toBe(200);

        // Re-claim and allow deletion once configured delay has elapsed (CLAIM_DELETE_DELAY_HOURS=0)
        const prevDelay = process.env.CLAIM_DELETE_DELAY_HOURS;
        process.env.CLAIM_DELETE_DELAY_HOURS = "0";
        try {
            await fetch(`${baseUrl}/api/items/${created.id}`, {
                method: "PATCH",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({status: "Claimed"}),
            });

            // Delete listing and confirm remaining unshared image + thumb files are removed from disk
            const delRes = await fetch(`${baseUrl}/api/items/${created.id}`, {
                method: "DELETE",
                headers: {Authorization: `Bearer ${token}`},
            });
            expect(delRes.status).toBe(204);

            // Clean up peer listing and confirm shared photo IS deleted once zero items reference it
            await fetch(`${baseUrl}/api/items/${peerId}`, {
                method: "PATCH",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({status: "Claimed"}),
            });
            const delPeerRes = await fetch(`${baseUrl}/api/items/${peerId}`, {
                method: "DELETE",
                headers: {Authorization: `Bearer ${token}`},
            });
            expect(delPeerRes.status).toBe(204);
            expect(await Bun.file(join(UPLOAD_DIR, sharedImg)).exists()).toBe(false);
            expect(await Bun.file(join(THUMB_DIR, sharedImg)).exists()).toBe(false);
        } finally {
            if (prevDelay === undefined) delete process.env.CLAIM_DELETE_DELAY_HOURS;
            else process.env.CLAIM_DELETE_DELAY_HOURS = prevDelay;
        }

        for (const img of afterPhotoDelete.images.slice(1)) {
            expect(await Bun.file(join(UPLOAD_DIR, img)).exists()).toBe(false);
            expect(await Bun.file(join(THUMB_DIR, img)).exists()).toBe(false);
            const deletedFullRes = await fetch(`${baseUrl}/uploads/${img}`);
            expect(deletedFullRes.status).toBe(404);
            const deletedThumbRes = await fetch(`${baseUrl}/thumbs/${img}`);
            expect(deletedThumbRes.status).toBe(404);
        }

        // Large >15 MB photo upload is accepted, resized/compressed under 15 MB, and auto-deleted with listing
        const largeWidth = 2800;
        const largeHeight = 2100;
        const rawPixels = Buffer.allocUnsafe(largeWidth * largeHeight * 3);
        for (let i = 0; i < rawPixels.length; i += 3) {
            rawPixels[i] = (i * 17) & 0xff;
            rawPixels[i + 1] = (i * 31) & 0xff;
            rawPixels[i + 2] = (i * 53) & 0xff;
        }
        const largePng = await sharp(rawPixels, {
            raw: {width: largeWidth, height: largeHeight, channels: 3},
        })
            .png({compressionLevel: 0})
            .toBuffer();
        expect(largePng.byteLength).toBeGreaterThan(15 * 1024 * 1024);

        const largeFd = new FormData();
        largeFd.append("title", "Large Camera Photo");
        largeFd.append("category", "Electronics");
        largeFd.append("location", "Reilly Center");
        largeFd.append("description", "High-res camera upload test");
        largeFd.append(
            "photos",
            new File([new Uint8Array(largePng)], "camera.png", {type: "image/png"}),
        );

        const largeCreateRes = await fetch(`${baseUrl}/api/items`, {
            method: "POST",
            headers: {Authorization: `Bearer ${token}`},
            body: largeFd,
        });
        expect(largeCreateRes.status).toBe(201);
        const largeCreated = (await largeCreateRes.json()) as {
            id: string;
            images: string[];
        };
        expect(largeCreated.images.length).toBe(1);
        const largeImgName = largeCreated.images[0]!;
        const storedLarge = Bun.file(join(UPLOAD_DIR, largeImgName));
        expect(storedLarge.size).toBeLessThan(15 * 1024 * 1024);
        const storedMeta = await sharp(await storedLarge.arrayBuffer()).metadata();
        expect(storedMeta.width).toBeLessThanOrEqual(2400);
        expect(storedMeta.height).toBeLessThanOrEqual(2400);

        const prevDelayLarge = process.env.CLAIM_DELETE_DELAY_HOURS;
        process.env.CLAIM_DELETE_DELAY_HOURS = "0";
        try {
            await fetch(`${baseUrl}/api/items/${largeCreated.id}`, {
                method: "PATCH",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({status: "Claimed"}),
            });
            const delLargeRes = await fetch(`${baseUrl}/api/items/${largeCreated.id}`, {
                method: "DELETE",
                headers: {Authorization: `Bearer ${token}`},
            });
            expect(delLargeRes.status).toBe(204);
        } finally {
            if (prevDelayLarge === undefined) delete process.env.CLAIM_DELETE_DELAY_HOURS;
            else process.env.CLAIM_DELETE_DELAY_HOURS = prevDelayLarge;
        }
        expect(await Bun.file(join(UPLOAD_DIR, largeImgName)).exists()).toBe(false);
        expect(await Bun.file(join(THUMB_DIR, largeImgName)).exists()).toBe(false);

        // Logout revokes token immediately
        const logoutRes = await fetch(`${baseUrl}/api/logout`, {
            method: "POST",
            headers: {Authorization: `Bearer ${token}`},
        });
        expect(logoutRes.status).toBe(204);

        const afterLogout = await fetch(`${baseUrl}/api/items`, {
            method: "POST",
            headers: {Authorization: `Bearer ${token}`},
            body: createFd,
        });
        expect(afterLogout.status).toBe(401);
    });

    test("rate-limits repeated failed logins over HTTP with 429", async () => {
        for (let i = 0; i < 10; i++) {
            const res = await fetch(`${baseUrl}/api/login`, {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({password: "bad"}),
            });
            expect(res.status).toBe(401);
            if (i === 0) {
                const errBody = (await res.json()) as { error: string };
                expect(errBody.error).toContain("Incorrect password");
                expect(errBody.error).toContain("Campus Safety");
            }
        }

        const blocked = await fetch(`${baseUrl}/api/login`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({password: "test-admin-password-123"}),
        });
        expect(blocked.status).toBe(429);
        expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);

        clearLoginFailures("127.0.0.1");
        clearLoginFailures("::ffff:127.0.0.1");
        clearLoginFailures("::1");
        clearLoginFailures("local");
    });

    test("handles 404 routes, invalid IDs, lazy thumbnail regeneration, and validation edge cases", async () => {
        // Public 404s, /gallery.html, and unsupported HTTP methods
        expect((await fetch(`${baseUrl}/gallery.html`)).status).toBe(200);
        expect((await fetch(`${baseUrl}/does-not-exist`)).status).toBe(404);
        expect((await fetch(`${baseUrl}/styles/missing.css`)).status).toBe(404);
        expect((await fetch(`${baseUrl}/api/unknown`)).status).toBe(404);
        expect(
            (await fetch(`${baseUrl}/api/unknown`, {method: "POST"})).status,
        ).toBe(404);
        expect(
            (await fetch(`${baseUrl}/api/items`, {method: "PUT"})).status,
        ).toBe(404);
        expect((await fetch(`${baseUrl}/uploads/missing-file.jpg`)).status).toBe(404);
        expect((await fetch(`${baseUrl}/thumbs/missing-file.jpg`)).status).toBe(404);

        // Single-item lookup errors
        expect((await fetch(`${baseUrl}/api/items/bad%20id!`)).status).toBe(400);
        expect((await fetch(`${baseUrl}/api/items/nonexistent-id-123`)).status).toBe(
            404,
        );

        // Logout without token is a safe 204
        expect(
            (await fetch(`${baseUrl}/api/logout`, {method: "POST"})).status,
        ).toBe(204);

        // Login with invalid JSON still fails with 401
        const badJsonLogin = await fetch(`${baseUrl}/api/login`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: "{not-json",
        });
        expect(badJsonLogin.status).toBe(401);
        clearLoginFailures("127.0.0.1");
        clearLoginFailures("::ffff:127.0.0.1");
        clearLoginFailures("::1");
        clearLoginFailures("local");

        // Oversized JSON payloads are rejected with 413 before buffering
        const oversizedLogin = await fetch(`${baseUrl}/api/login`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({password: "x".repeat(8192)}),
        });
        expect(oversizedLogin.status).toBe(413);

        const loginRes = await fetch(`${baseUrl}/api/login`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({password: "test-admin-password-123"}),
        });
        const {token} = (await loginRes.json()) as { token: string };

        // Unauthorized guards on PATCH, POST photos, DELETE photo, DELETE item
        expect(
            (await fetch(`${baseUrl}/api/items/any-id`, {method: "PATCH"})).status,
        ).toBe(401);
        expect(
            (await fetch(`${baseUrl}/api/items/any-id/photos`, {method: "POST"}))
                .status,
        ).toBe(401);
        expect(
            (
                await fetch(`${baseUrl}/api/items/any-id/photos/a.jpg`, {
                    method: "DELETE",
                })
            ).status,
        ).toBe(401);

        // POST /api/items validation errors: missing fields, long title/location, >10 photos
        const missingFd = new FormData();
        missingFd.append("title", "   ");
        missingFd.append("location", "Hall");
        missingFd.append("description", "Desc");
        expect(
            (
                await fetch(`${baseUrl}/api/items`, {
                    method: "POST",
                    headers: {Authorization: `Bearer ${token}`},
                    body: missingFd,
                })
            ).status,
        ).toBe(400);

        const longTitleFd = new FormData();
        longTitleFd.append("title", "t".repeat(121));
        longTitleFd.append("location", "Hall");
        longTitleFd.append("description", "Desc");
        expect(
            (
                await fetch(`${baseUrl}/api/items`, {
                    method: "POST",
                    headers: {Authorization: `Bearer ${token}`},
                    body: longTitleFd,
                })
            ).status,
        ).toBe(400);

        const jpgBytes = await makeTestImage("jpeg", 100, 80);
        const overMaxFilesFd = new FormData();
        overMaxFilesFd.append("title", "Too Many Photos");
        overMaxFilesFd.append("location", "Hall");
        overMaxFilesFd.append("description", "11 photos");
        for (let i = 0; i < 11; i++) {
            overMaxFilesFd.append(
                "photos",
                new File([jpgBytes], `p-${i}.jpg`, {type: "image/jpeg"}),
            );
        }
        expect(
            (
                await fetch(`${baseUrl}/api/items`, {
                    method: "POST",
                    headers: {Authorization: `Bearer ${token}`},
                    body: overMaxFilesFd,
                })
            ).status,
        ).toBe(400);

        // Create a 0-photo item cleanly
        const zeroPhotoFd = new FormData();
        zeroPhotoFd.append("title", "No Photo Keys");
        zeroPhotoFd.append("category", "Keys & Cards");
        zeroPhotoFd.append("location", "Main Desk");
        zeroPhotoFd.append("description", "Two keys on silver ring");
        const zeroRes = await fetch(`${baseUrl}/api/items`, {
            method: "POST",
            headers: {Authorization: `Bearer ${token}`},
            body: zeroPhotoFd,
        });
        expect(zeroRes.status).toBe(201);
        const zeroItem = (await zeroRes.json()) as { id: string; images: string[] };
        expect(zeroItem.images).toEqual([]);

        // PATCH errors & partial updates
        expect(
            (
                await fetch(`${baseUrl}/api/items/bad!id`, {
                    method: "PATCH",
                    headers: {
                        Authorization: `Bearer ${token}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({title: "X"}),
                })
            ).status,
        ).toBe(400);
        expect(
            (
                await fetch(`${baseUrl}/api/items/missing-id-999`, {
                    method: "PATCH",
                    headers: {
                        Authorization: `Bearer ${token}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({title: "X"}),
                })
            ).status,
        ).toBe(404);
        expect(
            (
                await fetch(`${baseUrl}/api/items/${zeroItem.id}`, {
                    method: "PATCH",
                    headers: {
                        Authorization: `Bearer ${token}`,
                        "Content-Type": "application/json",
                    },
                    body: "{bad-json",
                })
            ).status,
        ).toBe(400);
        expect(
            (
                await fetch(`${baseUrl}/api/items/${zeroItem.id}`, {
                    method: "PATCH",
                    headers: {
                        Authorization: `Bearer ${token}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({title: {nested: "object"}}),
                })
            ).status,
        ).toBe(400);
        expect(
            (
                await fetch(`${baseUrl}/api/items/${zeroItem.id}`, {
                    method: "PATCH",
                    headers: {
                        Authorization: `Bearer ${token}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({description: "d".repeat(20_000)}),
                })
            ).status,
        ).toBe(413);
        expect(
            (
                await fetch(`${baseUrl}/api/items/${zeroItem.id}`, {
                    method: "PATCH",
                    headers: {
                        Authorization: `Bearer ${token}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({category: "BogusCategory"}),
                })
            ).status,
        ).toBe(400);
        expect(
            (
                await fetch(`${baseUrl}/api/items/${zeroItem.id}`, {
                    method: "PATCH",
                    headers: {
                        Authorization: `Bearer ${token}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({status: "Found"}),
                })
            ).status,
        ).toBe(400);

        // Partial PATCH preserves existing fields & idempotent Claimed keeps original claimed_at
        const firstClaim = (await (
            await fetch(`${baseUrl}/api/items/${zeroItem.id}`, {
                method: "PATCH",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({status: "Claimed"}),
            })
        ).json()) as { claimed_at: string };
        await new Promise((r) => setTimeout(r, 10));
        const secondClaim = (await (
            await fetch(`${baseUrl}/api/items/${zeroItem.id}`, {
                method: "PATCH",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({title: "Renamed Keys", status: "Claimed"}),
            })
        ).json()) as { title: string; claimed_at: string; location: string };
        expect(secondClaim.title).toBe("Renamed Keys");
        expect(secondClaim.location).toBe("Main Desk");
        expect(secondClaim.claimed_at).toBe(firstClaim.claimed_at);

        // Append photos validation: empty batch -> 400, rollback on bad file, lazy thumb regeneration
        const emptyAppendFd = new FormData();
        expect(
            (
                await fetch(`${baseUrl}/api/items/${zeroItem.id}/photos`, {
                    method: "POST",
                    headers: {Authorization: `Bearer ${token}`},
                    body: emptyAppendFd,
                })
            ).status,
        ).toBe(400);

        const uploadsBefore = readdirSync(UPLOAD_DIR).sort();
        const badAppendFd = new FormData();
        badAppendFd.append(
            "photos",
            new File([jpgBytes], "ok.jpg", {type: "image/jpeg"}),
        );
        badAppendFd.append(
            "photos",
            new File(["corrupt"], "bad.jpg", {type: "image/jpeg"}),
        );
        expect(
            (
                await fetch(`${baseUrl}/api/items/${zeroItem.id}/photos`, {
                    method: "POST",
                    headers: {Authorization: `Bearer ${token}`},
                    body: badAppendFd,
                })
            ).status,
        ).toBe(400);
        expect(readdirSync(UPLOAD_DIR).sort()).toEqual(uploadsBefore);

        // Append 10 photos to hit cap, then verify 11th is rejected
        const tenFd = new FormData();
        for (let i = 0; i < 10; i++) {
            tenFd.append(
                "photos",
                new File([jpgBytes], `cap-${i}.jpg`, {type: "image/jpeg"}),
            );
        }
        const tenRes = await fetch(`${baseUrl}/api/items/${zeroItem.id}/photos`, {
            method: "POST",
            headers: {Authorization: `Bearer ${token}`},
            body: tenFd,
        });
        expect(tenRes.status).toBe(200);
        const tenItem = (await tenRes.json()) as { images: string[] };
        expect(tenItem.images.length).toBe(10);

        const eleventhFd = new FormData();
        eleventhFd.append(
            "photos",
            new File([jpgBytes], "extra.jpg", {type: "image/jpeg"}),
        );
        expect(
            (
                await fetch(`${baseUrl}/api/items/${zeroItem.id}/photos`, {
                    method: "POST",
                    headers: {Authorization: `Bearer ${token}`},
                    body: eleventhFd,
                })
            ).status,
        ).toBe(400);

        // Delete photo not on item -> 404
        expect(
            (
                await fetch(`${baseUrl}/api/items/${zeroItem.id}/photos/nope.jpg`, {
                    method: "DELETE",
                    headers: {Authorization: `Bearer ${token}`},
                })
            ).status,
        ).toBe(404);

        // Lazy thumbnail regeneration via HTTP GET /thumbs/:file
        const firstPhoto = tenItem.images[0]!;
        unlinkSync(join(THUMB_DIR, firstPhoto));
        expect(await Bun.file(join(THUMB_DIR, firstPhoto)).exists()).toBe(false);
        const regenRes = await fetch(`${baseUrl}/thumbs/${firstPhoto}`);
        expect(regenRes.status).toBe(200);
        expect(regenRes.headers.get("content-type")).toBe("image/jpeg");
        expect(regenRes.headers.get("cache-control")).toContain("immutable");
        expect(await Bun.file(join(THUMB_DIR, firstPhoto)).exists()).toBe(true);

        // Clean up listing when CLAIM_DELETE_DELAY_HOURS=0
        const prevDelay = process.env.CLAIM_DELETE_DELAY_HOURS;
        process.env.CLAIM_DELETE_DELAY_HOURS = "0";
        try {
            expect(
                (
                    await fetch(`${baseUrl}/api/items/bad!id`, {
                        method: "DELETE",
                        headers: {Authorization: `Bearer ${token}`},
                    })
                ).status,
            ).toBe(400);
            expect(
                (
                    await fetch(`${baseUrl}/api/items/missing-id-999`, {
                        method: "DELETE",
                        headers: {Authorization: `Bearer ${token}`},
                    })
                ).status,
            ).toBe(404);
            expect(
                (
                    await fetch(`${baseUrl}/api/items/${zeroItem.id}`, {
                        method: "DELETE",
                        headers: {Authorization: `Bearer ${token}`},
                    })
                ).status,
            ).toBe(204);
        } finally {
            if (prevDelay === undefined) delete process.env.CLAIM_DELETE_DELAY_HOURS;
            else process.env.CLAIM_DELETE_DELAY_HOURS = prevDelay;
        }
    });

    test("supports ETag 304 conditional requests and gzip compression on static assets", async () => {
        const first = await fetch(`${baseUrl}/scripts/app.js`, {
            headers: {"Accept-Encoding": "gzip"},
        });
        expect(first.status).toBe(200);
        const etag = first.headers.get("etag");
        expect(etag).toBeString();
        expect(first.headers.get("content-encoding")).toBe("gzip");

        const notModified = await fetch(`${baseUrl}/scripts/app.js`, {
            headers: {"If-None-Match": etag!},
        });
        expect(notModified.status).toBe(304);
        expect(notModified.headers.get("etag")).toBe(etag);
        expect(notModified.headers.get("x-content-type-options")).toBe("nosniff");
    });

    test("bundles and minifies client CSS/JS in prod mode while preserving unbundled mode in test", async () => {
        const prevEnv = process.env.DOLPHIN_ENV;
        try {
            delete process.env.DOLPHIN_ENV;
            const indexRes = await fetch(`${baseUrl}/`);
            expect(indexRes.status).toBe(200);
            const indexHtml = await indexRes.text();
            expect(indexHtml).toContain('src="/scripts/theme.js"');
            const appCssMatch = indexHtml.match(/href="(\/styles\/app-bundle-[a-f0-9]+\.css)"/);
            const appJsMatch = indexHtml.match(/src="(\/scripts\/app-bundle-[a-f0-9]+\.js)"/);
            expect(appCssMatch?.[1]).toBeString();
            expect(appJsMatch?.[1]).toBeString();

            const cssRes = await fetch(`${baseUrl}${appCssMatch![1]}`);
            expect(cssRes.status).toBe(200);
            expect(cssRes.headers.get("cache-control")).toContain("immutable");
            expect(cssRes.headers.get("content-type")).toContain("text/css");

            const jsRes = await fetch(`${baseUrl}${appJsMatch![1]}`);
            expect(jsRes.status).toBe(200);
            expect(jsRes.headers.get("cache-control")).toContain("immutable");
            const jsBody = await jsRes.text();
            expect(jsBody.length).toBeLessThan(80_000);
            expect(jsBody).toContain("DOMContentLoaded");

            const galleryRes = await fetch(`${baseUrl}/gallery`);
            expect(galleryRes.status).toBe(200);
            const galleryHtml = await galleryRes.text();
            const galCssMatch = galleryHtml.match(/href="(\/styles\/gallery-bundle-[a-f0-9]+\.css)"/);
            const galJsMatch = galleryHtml.match(/src="(\/scripts\/gallery-bundle-[a-f0-9]+\.js)"/);
            expect(galCssMatch?.[1]).toBeString();
            expect(galJsMatch?.[1]).toBeString();
            expect((await fetch(`${baseUrl}${galCssMatch![1]}`)).status).toBe(200);
            expect((await fetch(`${baseUrl}${galJsMatch![1]}`)).status).toBe(200);

            // In test env, unbundled source files are referenced directly
            process.env.DOLPHIN_ENV = "test";
            const devIndexHtml = await (await fetch(`${baseUrl}/`)).text();
            expect(devIndexHtml).toContain('src="/scripts/app.js"');
            expect(devIndexHtml).toContain('href="/styles/tokens.css"');
        } finally {
            if (prevEnv === undefined) delete process.env.DOLPHIN_ENV;
            else process.env.DOLPHIN_ENV = prevEnv;
        }
    });

    test("enforces proxy anti-spoofing, streaming 413 body limits, password rotation invalidation, strict PATCH types, and fail-closed delete", async () => {
        const prevTrust = process.env.TRUST_PROXY;
        const prevPass = process.env.ADMIN_PASSWORD;
        const prevDelay = process.env.CLAIM_DELETE_DELAY_HOURS;
        const targetIp = "198.51.100.200";

        try {
            // 1. With TRUST_PROXY=true, rotating CF-Connecting-IP and prepending spoofed XFF IPs still rate-limits the real client IP
            process.env.TRUST_PROXY = "true";
            clearLoginFailures(targetIp);
            for (let i = 0; i < 10; i++) {
                const res = await fetch(`${baseUrl}/api/login`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "CF-Connecting-IP": `203.0.113.${i + 1}`,
                        "X-Forwarded-For": `192.0.2.${i + 1}, ${targetIp}`,
                    },
                    body: JSON.stringify({password: "wrong"}),
                });
                expect(res.status).toBe(401);
            }
            const spoofBlocked = await fetch(`${baseUrl}/api/login`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "CF-Connecting-IP": "203.0.113.250",
                    "X-Forwarded-For": `192.0.2.250, ${targetIp}`,
                },
                body: JSON.stringify({password: "test-admin-password-123"}),
            });
            expect(spoofBlocked.status).toBe(429);

            // 2. Streaming oversized JSON body without Content-Length is rejected with 413
            const streamRes = await fetch(`${baseUrl}/api/login`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Forwarded-For": "198.51.100.201",
                },
                body: new ReadableStream({
                    start(controller) {
                        controller.enqueue(new TextEncoder().encode(`{"password":"${"a".repeat(6000)}"}`));
                        controller.close();
                    },
                }),
            });
            expect(streamRes.status).toBe(413);

            // 3. Rotating ADMIN_PASSWORD immediately invalidates previously issued Bearer tokens
            const loginRes = await fetch(`${baseUrl}/api/login`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Forwarded-For": "198.51.100.202",
                },
                body: JSON.stringify({password: "test-admin-password-123"}),
            });
            expect(loginRes.status).toBe(200);
            const {token} = (await loginRes.json()) as { token: string };

            process.env.ADMIN_PASSWORD = "rotated-secret-password-999";
            const rotatedSession = await fetch(`${baseUrl}/api/session`, {
                headers: {Authorization: `Bearer ${token}`},
            }).then((r) => r.json() as Promise<{ authenticated: boolean }>);
            expect(rotatedSession.authenticated).toBe(false);
            expect(
                (
                    await fetch(`${baseUrl}/api/items`, {
                        method: "POST",
                        headers: {Authorization: `Bearer ${token}`},
                    })
                ).status,
            ).toBe(401);

            // Log in with rotated password for remaining checks
            const newLoginRes = await fetch(`${baseUrl}/api/login`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Forwarded-For": "198.51.100.202",
                },
                body: JSON.stringify({password: "rotated-secret-password-999"}),
            });
            expect(newLoginRes.status).toBe(200);
            const {token: newToken} = (await newLoginRes.json()) as { token: string };

            // 4. Strict PATCH JSON validation rejects arrays and non-string text/category fields
            const badTimestampId = "bad-claim-ts-item";
            insertItem({
                id: badTimestampId,
                title: "Validation Target",
                category: "Other",
                location: "Hall",
                description: "Testing strict PATCH and fail-closed delete",
                status: "Claimed",
                claimed_at: "not-a-valid-timestamp",
                images: [],
                created_at: new Date().toISOString(),
            });

            for (const badPayload of [
                [],
                {location: 123},
                {description: true},
                {category: ["Other"]},
            ]) {
                const res = await fetch(`${baseUrl}/api/items/${badTimestampId}`, {
                    method: "PATCH",
                    headers: {
                        Authorization: `Bearer ${newToken}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify(badPayload),
                });
                expect(res.status).toBe(400);
            }

            // 5. Unparseable claimed_at fails closed with 409 even when delay is 0
            process.env.CLAIM_DELETE_DELAY_HOURS = "0";
            const failClosedDel = await fetch(`${baseUrl}/api/items/${badTimestampId}`, {
                method: "DELETE",
                headers: {Authorization: `Bearer ${newToken}`},
            });
            expect(failClosedDel.status).toBe(409);

            // 6. Capped 60-token short search query returns 200 cleanly
            const sixtyTokens = Array.from({length: 60}, () => "a").join(" ");
            const searchRes = await fetch(
                `${baseUrl}/api/items?q=${encodeURIComponent(sixtyTokens)}`,
            );
            expect(searchRes.status).toBe(200);

            // 7. Health endpoints return 200 with Cache-Control: no-store and security headers
            for (const healthPath of ["/health", "/api/health"]) {
                const hRes = await fetch(`${baseUrl}${healthPath}`);
                expect(hRes.status).toBe(200);
                expect(hRes.headers.get("cache-control")).toBe("no-store");
                expect(hRes.headers.get("x-content-type-options")).toBe("nosniff");
                const hJson = (await hRes.json()) as { ok: boolean; status: string };
                expect(hJson.ok).toBe(true);
                expect(hJson.status).toBe("ok");
            }

            // 8. PATCH /api/items/:id supports photo permutation reordering and rejects non-permutations/unsafe names
            const reorderTargetId = "reorder-api-item";
            insertItem({
                id: reorderTargetId,
                title: "Reorder Target",
                category: "Other",
                location: "Hall",
                description: "Testing photo permutation",
                status: "Unclaimed",
                claimed_at: null,
                images: ["p1.jpg", "p2.jpg", "p3.jpg"],
                created_at: new Date().toISOString(),
            });
            const badNameReorder = await fetch(`${baseUrl}/api/items/${reorderTargetId}`, {
                method: "PATCH",
                headers: {
                    Authorization: `Bearer ${newToken}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({images: ["../evil.jpg", "p2.jpg", "p3.jpg"]}),
            });
            expect(badNameReorder.status).toBe(400);

            const conflictReorder = await fetch(`${baseUrl}/api/items/${reorderTargetId}`, {
                method: "PATCH",
                headers: {
                    Authorization: `Bearer ${newToken}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({images: ["p1.jpg", "p2.jpg"]}),
            });
            expect(conflictReorder.status).toBe(409);

            const okReorder = await fetch(`${baseUrl}/api/items/${reorderTargetId}`, {
                method: "PATCH",
                headers: {
                    Authorization: `Bearer ${newToken}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({images: ["p3.jpg", "p1.jpg", "p2.jpg"]}),
            });
            expect(okReorder.status).toBe(200);
            const reorderedJson = (await okReorder.json()) as { images: string[] };
            expect(reorderedJson.images).toEqual(["p3.jpg", "p1.jpg", "p2.jpg"]);

            // 9. GET /api/items supports sort=relevance and cursor pagination
            const relApi = await fetch(
                `${baseUrl}/api/items?q=Reorder&sort=relevance&limit=1`,
            );
            expect(relApi.status).toBe(200);
            const curPage1 = (await (
                await fetch(`${baseUrl}/api/items?sort=newest&limit=1`)
            ).json()) as { nextCursor: string | null; hasMore: boolean };
            expect(curPage1.hasMore).toBe(true);
            expect(curPage1.nextCursor).toBeString();
            const curPage2 = await fetch(
                `${baseUrl}/api/items?sort=newest&limit=1&cursor=${encodeURIComponent(curPage1.nextCursor!)}`,
            );
            expect(curPage2.status).toBe(200);

            db.run("DELETE FROM items WHERE id = ?", [badTimestampId]);
            db.run("DELETE FROM items WHERE id = ?", [reorderTargetId]);
        } finally {
            clearLoginFailures(targetIp);
            clearLoginFailures("198.51.100.201");
            clearLoginFailures("198.51.100.202");
            if (prevTrust === undefined) delete process.env.TRUST_PROXY;
            else process.env.TRUST_PROXY = prevTrust;
            if (prevPass === undefined) delete process.env.ADMIN_PASSWORD;
            else process.env.ADMIN_PASSWORD = prevPass;
            if (prevDelay === undefined) delete process.env.CLAIM_DELETE_DELAY_HOURS;
            else process.env.CLAIM_DELETE_DELAY_HOURS = prevDelay;
        }
    });
});
