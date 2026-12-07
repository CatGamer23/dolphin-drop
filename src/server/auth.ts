import {createHash, randomBytes, timingSafeEqual} from "node:crypto";

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_SESSIONS = 64;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES = 10;

// Map of SHA-256 token digest -> expiration timestamp
const activeSessions = new Map<string, number>();
// Map of client IP -> { count, resetAt }
const loginFailures = new Map<string, { count: number; resetAt: number }>();

function getConfiguredPassword(): string {
    return (process.env.ADMIN_PASSWORD ?? "").trim();
}

function sha256(value: string): Buffer {
    return createHash("sha256").update(value, "utf8").digest();
}

function sha256Hex(value: string): string {
    return sha256(value).toString("hex");
}

function safeEqualText(a: string, b: string): boolean {
    return timingSafeEqual(sha256(a), sha256(b));
}

function pruneExpired(
    map: Map<string, number> | Map<string, { resetAt: number }>,
    now: number,
): void {
    for (const [key, val] of map) {
        const expiresAt = typeof val === "number" ? val : val.resetAt;
        if (expiresAt <= now) {
            map.delete(key);
        }
    }
}

export function getLoginRetryAfterSec(ip: string): number {
    const now = Date.now();
    const entry = loginFailures.get(ip);
    if (!entry) return 0;
    if (entry.resetAt <= now) {
        loginFailures.delete(ip);
        return 0;
    }
    if (entry.count >= MAX_LOGIN_FAILURES) {
        return Math.ceil((entry.resetAt - now) / 1000);
    }
    return 0;
}

export function recordLoginFailure(ip: string): void {
    const now = Date.now();
    if (loginFailures.size > 256) {
        pruneExpired(loginFailures, now);
    }
    const entry = loginFailures.get(ip);
    if (!entry || entry.resetAt <= now) {
        loginFailures.set(ip, {count: 1, resetAt: now + RATE_WINDOW_MS});
        return;
    }
    entry.count += 1;
}

export function clearLoginFailures(ip: string): void {
    loginFailures.delete(ip);
}

export function verifyAdminLogin(password: unknown): string | null {
    const configured = getConfiguredPassword();
    if (
        !configured ||
        typeof password !== "string" ||
        password.length === 0 ||
        password.length > 256
    ) {
        return null;
    }

    if (!safeEqualText(password, configured)) {
        return null;
    }

    const now = Date.now();
    pruneExpired(activeSessions, now);

    if (activeSessions.size >= MAX_SESSIONS) {
        const oldestKey = activeSessions.keys().next().value;
        if (oldestKey) activeSessions.delete(oldestKey);
    }

    const token = randomBytes(32).toString("base64url");
    activeSessions.set(sha256Hex(token), now + SESSION_TTL_MS);
    return token;
}

function extractBearerToken(req: Request): string | null {
    const header = req.headers.get("authorization") ?? "";
    if (!header.startsWith("Bearer ")) return null;
    const token = header.slice(7).trim();
    return token.length > 0 && token.length <= 128 ? token : null;
}

export function isAdminRequest(req: Request): boolean {
    const token = extractBearerToken(req);
    if (!token) return false;

    const digest = sha256Hex(token);
    const expiresAt = activeSessions.get(digest);
    if (expiresAt === undefined) return false;

    if (expiresAt <= Date.now()) {
        activeSessions.delete(digest);
        return false;
    }
    return true;
}

export function revokeAdminSession(req: Request): void {
    const token = extractBearerToken(req);
    if (!token) return;
    activeSessions.delete(sha256Hex(token));
}
