import "../helpers/test-env";
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {
    getClaimDeleteDelayHours,
    getClaimDeleteDelayMs,
    getPublicConfig,
    getTrustProxy,
    resolveAppEnv,
    resolveDataDir,
} from "../../src/server/config";
import {jsonError, serveJpegFile, servePublicAsset, withSecurityHeaders,} from "../../src/server/http";
import {makeTestImage, TEST_DATA_DIR} from "../helpers/test-env";

describe("server config and HTTP helpers", () => {
    test("resolveAppEnv and resolveDataDir respect DOLPHIN_ENV and DOLPHIN_DATA_DIR", () => {
        const prevEnv = process.env.DOLPHIN_ENV;
        const prevDir = process.env.DOLPHIN_DATA_DIR;
        try {
            process.env.DOLPHIN_ENV = "test";
            expect(resolveAppEnv()).toBe("test");
            process.env.DOLPHIN_ENV = "production";
            expect(resolveAppEnv()).toBe("production");
            delete process.env.DOLPHIN_ENV;
            expect(resolveAppEnv()).toBe("production");

            expect(resolveDataDir()).toBe(TEST_DATA_DIR);
            delete process.env.DOLPHIN_DATA_DIR;
            expect(resolveDataDir()).toEndWith(join("data", "production"));
        } finally {
            if (prevEnv === undefined) delete process.env.DOLPHIN_ENV;
            else process.env.DOLPHIN_ENV = prevEnv;
            if (prevDir === undefined) delete process.env.DOLPHIN_DATA_DIR;
            else process.env.DOLPHIN_DATA_DIR = prevDir;
        }
    });

    test("getTrustProxy and claim delete delay helpers clamp and fallback cleanly", () => {
        const prevTrust = process.env.TRUST_PROXY;
        const prevDelay = process.env.CLAIM_DELETE_DELAY_HOURS;
        try {
            process.env.TRUST_PROXY = "TRUE";
            expect(getTrustProxy()).toBe(true);
            process.env.TRUST_PROXY = " false ";
            expect(getTrustProxy()).toBe(false);

            process.env.CLAIM_DELETE_DELAY_HOURS = "0";
            expect(getClaimDeleteDelayHours()).toBe(0);
            expect(getClaimDeleteDelayMs()).toBe(0);

            process.env.CLAIM_DELETE_DELAY_HOURS = "-10";
            expect(getClaimDeleteDelayHours()).toBe(24);

            process.env.CLAIM_DELETE_DELAY_HOURS = "not-a-number";
            expect(getClaimDeleteDelayHours()).toBe(24);

            process.env.CLAIM_DELETE_DELAY_HOURS = "99999";
            expect(getClaimDeleteDelayHours()).toBe(8760);

            process.env.CLAIM_DELETE_DELAY_HOURS = "1.5";
            expect(getClaimDeleteDelayHours()).toBe(1.5);
            expect(getClaimDeleteDelayMs()).toBe(5_400_000);
        } finally {
            if (prevTrust === undefined) delete process.env.TRUST_PROXY;
            else process.env.TRUST_PROXY = prevTrust;
            if (prevDelay === undefined) delete process.env.CLAIM_DELETE_DELAY_HOURS;
            else process.env.CLAIM_DELETE_DELAY_HOURS = prevDelay;
        }
    });

    test("getPublicConfig returns expected configuration structure", () => {
        const cfg = getPublicConfig();
        expect(cfg.appName.length).toBeGreaterThan(0);
        expect(cfg.appSubtitle.length).toBeGreaterThan(0);
        expect(cfg.campusName.length).toBeGreaterThan(0);
        expect(Array.isArray(cfg.categories)).toBe(true);
        expect(cfg.categories.length).toBeGreaterThan(0);
        expect(cfg.maxFilesPerItem).toBeGreaterThan(0);
        expect(cfg.maxUploadMb).toBeGreaterThan(0);
        expect(cfg.pageSize).toBeGreaterThan(0);
        expect(cfg.claimDeleteDelayHours).toBeGreaterThanOrEqual(0);
    });

    test("withSecurityHeaders preserves existing headers and sets all defaults", () => {
        const res = new Response("ok", {
            headers: {"X-Frame-Options": "SAMEORIGIN"},
        });
        withSecurityHeaders(res);
        expect(res.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
        expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
        expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
        expect(res.headers.get("Permissions-Policy")).toContain("camera=()");
        expect(res.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
        expect(res.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
        expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
    });

    test("jsonError formats status, error body, and custom headers", async () => {
        const res = jsonError("Too many requests", 429, {"Retry-After": "60"});
        expect(res.status).toBe(429);
        expect(res.headers.get("Retry-After")).toBe("60");
        expect(await res.json()).toEqual({error: "Too many requests"});
    });

    test("servePublicAsset enforces path safety and serves valid static assets", async () => {
        const rootRes = await servePublicAsset("/");
        expect(rootRes?.status).toBe(200);
        expect(rootRes?.headers.get("Content-Type")).toContain("text/html");
        expect(rootRes?.headers.get("Cache-Control")).toBe("no-cache");

        const galleryHtmlRes = await servePublicAsset("/gallery.html");
        expect(galleryHtmlRes?.status).toBe(200);
        expect(galleryHtmlRes?.headers.get("Content-Type")).toContain("text/html");

        const svgRes = await servePublicAsset("/images/lemoyne-logo.svg");
        expect(svgRes?.status).toBe(200);
        expect(svgRes?.headers.get("Content-Type")).toBe("image/svg+xml; charset=utf-8");
        expect(svgRes?.headers.get("Cache-Control")).toContain("max-age=86400");

        const cssRes = await servePublicAsset("/styles/tokens.css");
        expect(cssRes?.status).toBe(200);
        expect(cssRes?.headers.get("Content-Type")).toBe("text/css; charset=utf-8");

        const jsRes = await servePublicAsset("/scripts/api.js");
        expect(jsRes?.status).toBe(200);
        expect(jsRes?.headers.get("Content-Type")).toBe("application/javascript; charset=utf-8");

        expect(await servePublicAsset("/styles/missing.css")).toBeNull();
        expect(await servePublicAsset("/scripts/../../src/index.ts")).toBeNull();
        expect(await servePublicAsset("/images/photo.jpg")).toBeNull();
        expect(await servePublicAsset("/unknown")).toBeNull();
    });

    test("serveJpegFile serves immutable JPEG headers", async () => {
        const path = join(TEST_DATA_DIR, "http-test.jpg");
        await Bun.write(path, await makeTestImage("jpeg", 40, 40));
        const res = serveJpegFile(path);
        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toBe("image/jpeg");
        expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    });
});
