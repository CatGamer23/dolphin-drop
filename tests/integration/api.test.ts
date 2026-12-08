import "../helpers/test-env";
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {readdirSync} from "node:fs";
import {join} from "node:path";
import sharp from "sharp";
import {startServer} from "../../src/server/app";
import {clearLoginFailures} from "../../src/server/auth";
import {db} from "../../src/server/db/connection";
import {insertItem} from "../../src/server/db/mutations";
import {THUMB_DIR, UPLOAD_DIR} from "../../src/server/images";
import {makeTestImage} from "../helpers/test-env";

let server: ReturnType<typeof startServer>;
let baseUrl = "";

beforeAll(() => {
    // noinspection SqlWithoutWhere
    db.run("DELETE FROM items");
    clearLoginFailures("127.0.0.1");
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
        expect(cfgRes.maxFilesPerItem).toBe(10);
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
        clearLoginFailures("::1");
        clearLoginFailures("local");
    });
});
