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

        revokeAdminSession(validReq);
        expect(isAdminRequest(validReq)).toBe(false);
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

    test("resolveClientIp ignores forwarded headers unless TRUST_PROXY=true", () => {
        const prevTrustProxy = process.env.TRUST_PROXY;
        try {
            const req = new Request("http://localhost/api/login", {
                headers: {
                    "x-forwarded-for": "203.0.113.9, 10.0.0.1",
                    "x-real-ip": "198.51.100.5",
                },
            });

            process.env.TRUST_PROXY = "false";
            expect(resolveClientIp(req, "127.0.0.1")).toBe("127.0.0.1");

            process.env.TRUST_PROXY = "true";
            expect(resolveClientIp(req, "127.0.0.1")).toBe("203.0.113.9");

            const badHeaderReq = new Request("http://localhost/api/login", {
                headers: {"x-forwarded-for": "not-an-ip"},
            });
            expect(resolveClientIp(badHeaderReq, "127.0.0.1")).toBe("127.0.0.1");
        } finally {
            if (prevTrustProxy === undefined) delete process.env.TRUST_PROXY;
            else process.env.TRUST_PROXY = prevTrustProxy;
        }
    });
});
