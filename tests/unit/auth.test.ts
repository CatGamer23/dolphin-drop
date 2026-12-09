import "../helpers/test-env";
import {describe, expect, test} from "bun:test";
import {
    clearLoginFailures,
    getLoginRetryAfterSec,
    isAdminRequest,
    recordLoginFailure,
    resolveClientIp,
    revokeAdminSession,
    verifyAdminLogin,
} from "../../src/server/auth";
import {db} from "../../src/server/db/connection";

describe("auth security model", () => {
    test("rejects invalid, empty, oversized, and non-string passwords", () => {
        expect(verifyAdminLogin("")).toBeNull();
        expect(verifyAdminLogin("wrong-password")).toBeNull();
        expect(verifyAdminLogin(null)).toBeNull();
        expect(verifyAdminLogin(123456)).toBeNull();
        expect(verifyAdminLogin("a".repeat(300))).toBeNull();
    });

    test("rejects login when ADMIN_PASSWORD is unset", () => {
        const prev = process.env.ADMIN_PASSWORD;
        try {
            process.env.ADMIN_PASSWORD = "";
            expect(verifyAdminLogin("test-admin-password-123")).toBeNull();
        } finally {
            process.env.ADMIN_PASSWORD = prev;
        }
    });

    test("issues high-entropy base64url tokens and validates Bearer headers", () => {
        const token = verifyAdminLogin("test-admin-password-123");
        expect(token).toBeString();
        expect(token!.length).toBeGreaterThanOrEqual(40);
        expect(/^[A-Za-z0-9_-]+$/.test(token!)).toBe(true);

        const validReq = new Request("http://localhost/api/items", {
            headers: {Authorization: `Bearer ${token}`},
        });
        expect(isAdminRequest(validReq)).toBe(true);

        const missingReq = new Request("http://localhost/api/items");
        expect(isAdminRequest(missingReq)).toBe(false);

        const wrongSchemeReq = new Request("http://localhost/api/items", {
            headers: {Authorization: `Basic ${token}`},
        });
        expect(isAdminRequest(wrongSchemeReq)).toBe(false);

        const tamperedReq = new Request("http://localhost/api/items", {
            headers: {Authorization: `Bearer ${token}x`},
        });
        expect(isAdminRequest(tamperedReq)).toBe(false);

        // Session digest is persisted in SQLite and removed on revoke
        // noinspection SqlResolve
        const sessionCountBefore = (
            db.query("SELECT COUNT(*) AS count FROM sessions").get() as { count: number }
        ).count;
        expect(sessionCountBefore).toBeGreaterThanOrEqual(1);

        revokeAdminSession(validReq);
        expect(isAdminRequest(validReq)).toBe(false);
        // noinspection SqlResolve
        const sessionCountAfter = (
            db.query("SELECT COUNT(*) AS count FROM sessions").get() as { count: number }
        ).count;
        expect(sessionCountAfter).toBe(sessionCountBefore - 1);
    });

    test("revoking one session does not invalidate another admin session", () => {
        const t1 = verifyAdminLogin("test-admin-password-123")!;
        const t2 = verifyAdminLogin("test-admin-password-123")!;
        const r1 = new Request("http://localhost/", {
            headers: {Authorization: `Bearer ${t1}`},
        });
        const r2 = new Request("http://localhost/", {
            headers: {Authorization: `Bearer ${t2}`},
        });

        expect(isAdminRequest(r1)).toBe(true);
        expect(isAdminRequest(r2)).toBe(true);

        revokeAdminSession(r1);
        expect(isAdminRequest(r1)).toBe(false);
        expect(isAdminRequest(r2)).toBe(true);

        revokeAdminSession(r2);
    });

    test("rate-limits after 10 failed login attempts and clears on success", () => {
        const ip = "198.51.100.77";
        clearLoginFailures(ip);
        expect(getLoginRetryAfterSec(ip)).toBe(0);

        for (let i = 0; i < 9; i++) {
            recordLoginFailure(ip);
            expect(getLoginRetryAfterSec(ip)).toBe(0);
        }

        recordLoginFailure(ip);
        const retryAfter = getLoginRetryAfterSec(ip);
        expect(retryAfter).toBeGreaterThan(0);

        clearLoginFailures(ip);
        expect(getLoginRetryAfterSec(ip)).toBe(0);
    });

    test("resolveClientIp enforces TRUST_PROXY modes and resists header spoofing", () => {
        const prevTrustProxy = process.env.TRUST_PROXY;
        try {
            const req = new Request("http://localhost/api/login", {
                headers: {
                    "cf-connecting-ip": "2001:db8::99",
                    "x-forwarded-for": "203.0.113.9, 198.51.100.77",
                    "x-real-ip": "198.51.100.5",
                },
            });

            process.env.TRUST_PROXY = "false";
            expect(resolveClientIp(req, "127.0.0.1")).toBe("127.0.0.1");

            // Standard proxy mode ignores CF-Connecting-IP and prefers X-Real-IP
            process.env.TRUST_PROXY = "true";
            expect(resolveClientIp(req, "127.0.0.1")).toBe("198.51.100.5");

            // Without X-Real-IP, rightmost valid X-Forwarded-For entry wins (blocks leftmost spoofing)
            const xffOnlyReq = new Request("http://localhost/api/login", {
                headers: {
                    "cf-connecting-ip": "2001:db8::99",
                    "x-forwarded-for": "203.0.113.9, 198.51.100.77",
                },
            });
            expect(resolveClientIp(xffOnlyReq, "127.0.0.1")).toBe("198.51.100.77");

            const badHeaderReq = new Request("http://localhost/api/login", {
                headers: {"x-forwarded-for": "not-an-ip"},
            });
            expect(resolveClientIp(badHeaderReq, "127.0.0.1")).toBe("127.0.0.1");

            // Cloudflare mode trusts CF-Connecting-IP first, then X-Real-IP / rightmost XFF
            process.env.TRUST_PROXY = "cloudflare";
            expect(resolveClientIp(req, "127.0.0.1")).toBe("2001:db8::99");

            const mixedXffReq = new Request("http://localhost/api/login", {
                headers: {
                    "x-forwarded-for": "198.51.100.42, unknown",
                },
            });
            expect(resolveClientIp(mixedXffReq, "127.0.0.1")).toBe("198.51.100.42");

            const realIpOnlyReq = new Request("http://localhost/api/login", {
                headers: {"x-real-ip": "198.51.100.5"},
            });
            expect(resolveClientIp(realIpOnlyReq, null)).toBe("198.51.100.5");

            const noHeaderNoPeerReq = new Request("http://localhost/api/login");
            expect(resolveClientIp(noHeaderNoPeerReq, null)).toBe("local");
        } finally {
            if (prevTrustProxy === undefined) delete process.env.TRUST_PROXY;
            else process.env.TRUST_PROXY = prevTrustProxy;
        }
    });

    test("rotating or unsetting ADMIN_PASSWORD invalidates existing sessions", () => {
        const prevPass = process.env.ADMIN_PASSWORD;
        try {
            process.env.ADMIN_PASSWORD = "initial-password-123";
            const tok = verifyAdminLogin("initial-password-123")!;
            const req = new Request("http://localhost/api/items", {
                headers: {Authorization: `Bearer ${tok}`},
            });
            expect(isAdminRequest(req)).toBe(true);

            process.env.ADMIN_PASSWORD = "rotated-password-456";
            expect(isAdminRequest(req)).toBe(false);

            process.env.ADMIN_PASSWORD = "initial-password-123";
            expect(isAdminRequest(req)).toBe(false);

            const tok2 = verifyAdminLogin("initial-password-123")!;
            const req2 = new Request("http://localhost/api/items", {
                headers: {Authorization: `Bearer ${tok2}`},
            });
            expect(isAdminRequest(req2)).toBe(true);
            process.env.ADMIN_PASSWORD = "";
            expect(isAdminRequest(req2)).toBe(false);
        } finally {
            process.env.ADMIN_PASSWORD = prevPass;
        }
    });

    test("caps tracked loginFailures entries to prevent unbounded memory growth", () => {
        const firstIp = "10.99.0.1";
        clearLoginFailures(firstIp);
        for (let i = 0; i < 10; i++) {
            recordLoginFailure(firstIp);
        }
        expect(getLoginRetryAfterSec(firstIp)).toBeGreaterThan(0);

        const totalExtra = 4096;
        const extraIps: string[] = [];
        for (let i = 0; i < totalExtra; i++) {
            const a = (i >> 8) & 0xff;
            const b = i & 0xff;
            const ip = `10.100.${a}.${b}`;
            extraIps.push(ip);
            recordLoginFailure(ip);
        }

        // Oldest entry was evicted when exceeding MAX_LOGIN_FAILURE_ENTRIES (4096)
        expect(getLoginRetryAfterSec(firstIp)).toBe(0);

        // Most recent IP remains tracked and locks out at 10 failures
        const newestIp = extraIps[extraIps.length - 1]!;
        for (let i = 1; i < 10; i++) {
            recordLoginFailure(newestIp);
        }
        expect(getLoginRetryAfterSec(newestIp)).toBeGreaterThan(0);

        for (const ip of extraIps) {
            clearLoginFailures(ip);
        }
    });

    test("handles 256-char passwords, malformed Bearer tokens, MAX_SESSIONS eviction, and per-IP rate limits", () => {
        const prevPass = process.env.ADMIN_PASSWORD;
        try {
            const maxPass = "p".repeat(256);
            process.env.ADMIN_PASSWORD = maxPass;
            const tok256 = verifyAdminLogin(maxPass);
            expect(tok256).toBeString();
            expect(verifyAdminLogin("p".repeat(257))).toBeNull();
            if (tok256) {
                revokeAdminSession(
                    new Request("http://localhost/", {
                        headers: {Authorization: `Bearer ${tok256}`},
                    }),
                );
            }
        } finally {
            process.env.ADMIN_PASSWORD = prevPass;
        }

        // Malformed Bearer headers and safe no-op revocations
        for (const authHeader of [
            "",
            "Bearer",
            "Bearer ",
            "Bearer    ",
            `Bearer ${"a".repeat(129)}`,
        ]) {
            const req = new Request("http://localhost/", {
                headers: authHeader ? {Authorization: authHeader} : {},
            });
            expect(isAdminRequest(req)).toBe(false);
            revokeAdminSession(req);
        }

        // Trimmed Bearer token works
        const activeToken = verifyAdminLogin("test-admin-password-123")!;
        const paddedReq = new Request("http://localhost/", {
            headers: {Authorization: `Bearer   ${activeToken}   `},
        });
        expect(isAdminRequest(paddedReq)).toBe(true);
        revokeAdminSession(paddedReq);

        // MAX_SESSIONS (64) evicts the oldest session when exceeded
        const issued: string[] = [];
        for (let i = 0; i < 65; i++) {
            const t = verifyAdminLogin("test-admin-password-123");
            expect(t).toBeString();
            issued.push(t!);
        }
        expect(
            isAdminRequest(
                new Request("http://localhost/", {
                    headers: {Authorization: `Bearer ${issued[0]}`},
                }),
            ),
        ).toBe(false);
        expect(
            isAdminRequest(
                new Request("http://localhost/", {
                    headers: {Authorization: `Bearer ${issued[64]}`},
                }),
            ),
        ).toBe(true);
        for (const t of issued) {
            revokeAdminSession(
                new Request("http://localhost/", {
                    headers: {Authorization: `Bearer ${t}`},
                }),
            );
        }

        // Rate limiting is isolated per IP and prunes large maps safely
        const ipA = "203.0.113.10";
        const ipB = "203.0.113.11";
        for (let i = 0; i < 10; i++) recordLoginFailure(ipA);
        expect(getLoginRetryAfterSec(ipA)).toBeGreaterThan(0);
        expect(getLoginRetryAfterSec(ipB)).toBe(0);
        clearLoginFailures(ipA);

        for (let i = 0; i < 260; i++) {
            recordLoginFailure(`192.0.2.${i}`);
        }
        for (let i = 0; i < 260; i++) {
            clearLoginFailures(`192.0.2.${i}`);
        }
    });
});
