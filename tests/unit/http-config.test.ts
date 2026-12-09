import "../helpers/test-env";
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {
    DEFAULT_BRAND_LOGO_URL,
    getBrandAccentColor,
    getBrandLogoUrl,
    getBrandPrimaryColor,
    getClaimDeleteDelayHours,
    getClaimDeleteDelayMs,
    getPublicConfig,
    getTrustProxy,
    getTrustProxyMode,
    IMAGE_QUALITY,
    parseBrandLogoUrl,
    parseHexColor,
    resolveAppEnv,
    resolveDataDir,
    START_MAX_DIM,
    THUMB_QUALITY,
} from "../../src/server/config";
import {buildBrandThemeCss} from "../../src/server/assets";
import {jsonError, readJsonBody, serveJpegFile, servePublicAsset, withSecurityHeaders,} from "../../src/server/http";
import {makeTestImage, TEST_DATA_DIR} from "../helpers/test-env";

describe("server config and HTTP helpers", () => {
    test("resolveAppEnv and resolveDataDir respect DOLPHIN_ENV and DOLPHIN_DATA_DIR", () => {
        const prevEnv = process.env.DOLPHIN_ENV;
        const prevDir = process.env.DOLPHIN_DATA_DIR;
        try {
            process.env.DOLPHIN_ENV = "test";
            expect(resolveAppEnv()).toBe("test");
            process.env.DOLPHIN_ENV = "prod";
            expect(resolveAppEnv()).toBe("prod");
            delete process.env.DOLPHIN_ENV;
            expect(resolveAppEnv()).toBe("prod");

            expect(resolveDataDir()).toBe(TEST_DATA_DIR);
            delete process.env.DOLPHIN_DATA_DIR;
            expect(resolveDataDir()).toEndWith(join("data", "prod"));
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
            expect(getTrustProxyMode()).toBe("proxy");
            process.env.TRUST_PROXY = "cloudflare";
            expect(getTrustProxy()).toBe(true);
            expect(getTrustProxyMode()).toBe("cloudflare");
            process.env.TRUST_PROXY = " false ";
            expect(getTrustProxy()).toBe(false);
            expect(getTrustProxyMode()).toBe("off");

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
        expect(cfg.brandLogoUrl).toBe(DEFAULT_BRAND_LOGO_URL);
        expect(Array.isArray(cfg.categories)).toBe(true);
        expect(cfg.categories.length).toBeGreaterThan(0);
        expect(cfg.maxFilesPerItem).toBeGreaterThan(0);
        expect(cfg.maxUploadMb).toBeGreaterThan(0);
        expect(cfg.maxImageDim).toBe(START_MAX_DIM);
        expect(cfg.pageSize).toBeGreaterThan(0);
        expect(cfg.claimDeleteDelayHours).toBeGreaterThanOrEqual(0);
        expect(IMAGE_QUALITY).toBe(82);
        expect(THUMB_QUALITY).toBe(78);
    });

    test("branding parsers validate logo URLs and hex colors safely and serve overrides", async () => {
        expect(parseBrandLogoUrl("/images/custom-logo.svg")).toBe("/images/custom-logo.svg");
        expect(parseBrandLogoUrl("  /images/campus_crest.png  ")).toBe("/images/campus_crest.png");
        expect(parseBrandLogoUrl("")).toBe(DEFAULT_BRAND_LOGO_URL);
        expect(parseBrandLogoUrl("//evil.example/logo.svg")).toBe(DEFAULT_BRAND_LOGO_URL);
        expect(parseBrandLogoUrl("https://evil.example/logo.svg")).toBe(DEFAULT_BRAND_LOGO_URL);
        expect(parseBrandLogoUrl("javascript:alert(1)")).toBe(DEFAULT_BRAND_LOGO_URL);
        expect(parseBrandLogoUrl("/images/../secret.svg")).toBe(DEFAULT_BRAND_LOGO_URL);
        expect(parseBrandLogoUrl('/images/logo.svg" onerror="x')).toBe(DEFAULT_BRAND_LOGO_URL);

        expect(parseHexColor("#063")).toBe("#006633");
        expect(parseHexColor("  #1A2B3C  ")).toBe("#1a2b3c");
        expect(parseHexColor("")).toBe("");
        expect(parseHexColor("red")).toBe("");
        expect(parseHexColor("#12345")).toBe("");
        expect(parseHexColor("#000000; } body { color: red")).toBe("");

        expect(buildBrandThemeCss("", "")).toBe("");
        const themeCss = buildBrandThemeCss("#1d4ed8", "#f59e0b");
        expect(themeCss).toContain("--brand-green: #1d4ed8;");
        expect(themeCss).toContain("--brand-gold: #f59e0b;");
        expect(themeCss).toContain(':root[data-theme="dark"]');

        const prevEnv = process.env.DOLPHIN_ENV;
        const prevLogo = process.env.BRAND_LOGO_URL;
        const prevPrimary = process.env.BRAND_PRIMARY_COLOR;
        const prevAccent = process.env.BRAND_ACCENT_COLOR;
        try {
            process.env.DOLPHIN_ENV = "test";
            process.env.BRAND_LOGO_URL = "/images/custom-crest.png";
            process.env.BRAND_PRIMARY_COLOR = "#123456";
            process.env.BRAND_ACCENT_COLOR = "#abcdef";

            expect(getBrandLogoUrl()).toBe("/images/custom-crest.png");
            expect(getBrandPrimaryColor()).toBe("#123456");
            expect(getBrandAccentColor()).toBe("#abcdef");
            expect(getPublicConfig().brandLogoUrl).toBe("/images/custom-crest.png");

            const cssRes = await servePublicAsset("/styles/tokens.css");
            const cssText = await cssRes?.text();
            expect(cssText).toContain("--brand-green: #123456;");
            expect(cssText).toContain("--brand-gold: #abcdef;");

            const htmlRes = await servePublicAsset("/");
            const htmlText = await htmlRes?.text();
            expect(htmlText).toContain('src="/images/custom-crest.png"');
            expect(htmlText).not.toContain('src="/images/lemoyne-logo.svg"');
        } finally {
            if (prevEnv === undefined) delete process.env.DOLPHIN_ENV;
            else process.env.DOLPHIN_ENV = prevEnv;
            if (prevLogo === undefined) delete process.env.BRAND_LOGO_URL;
            else process.env.BRAND_LOGO_URL = prevLogo;
            if (prevPrimary === undefined) delete process.env.BRAND_PRIMARY_COLOR;
            else process.env.BRAND_PRIMARY_COLOR = prevPrimary;
            if (prevAccent === undefined) delete process.env.BRAND_ACCENT_COLOR;
            else process.env.BRAND_ACCENT_COLOR = prevAccent;
        }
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

    test("readJsonBody enforces Content-Length and streaming size caps", async () => {
        const headerOverReq = new Request("http://localhost/api/login", {
            method: "POST",
            headers: {"Content-Length": "5000", "Content-Type": "application/json"},
            body: JSON.stringify({password: "ok"}),
        });
        const headerOver = await readJsonBody(headerOverReq, 1024);
        expect(headerOver.ok).toBe(false);
        if (!headerOver.ok) {
            expect(headerOver.tooLarge).toBe(true);
            expect(headerOver.response.status).toBe(413);
        }

        const streamOverReq = new Request("http://localhost/api/login", {
            method: "POST",
            body: new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode(`{"password":"${"a".repeat(2048)}"}`));
                    controller.close();
                },
            }),
        });
        const streamOver = await readJsonBody(streamOverReq, 512);
        expect(streamOver.ok).toBe(false);
        if (!streamOver.ok) {
            expect(streamOver.tooLarge).toBe(true);
            expect(streamOver.response.status).toBe(413);
        }

        const badJson = await readJsonBody(
            new Request("http://localhost/api/login", {method: "POST", body: "{bad"}),
            1024,
        );
        expect(badJson.ok).toBe(false);
        if (!badJson.ok) {
            expect(badJson.tooLarge).toBe(false);
            expect(badJson.response.status).toBe(400);
        }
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
