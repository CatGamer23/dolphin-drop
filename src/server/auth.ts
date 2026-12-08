import {createHash, randomBytes, timingSafeEqual} from "node:crypto";
import {isIP} from "node:net";
import {getTrustProxy, LOGIN_RATE_WINDOW_MINUTES, MAX_LOGIN_FAILURES, MAX_SESSIONS, SESSION_TTL_HOURS,} from "./config";
import {db} from "./db/connection";

const SESSION_TTL_MS = SESSION_TTL_HOURS * 60 * 60 * 1000;
const RATE_WINDOW_MS = LOGIN_RATE_WINDOW_MINUTES * 60 * 1000;

export function resolveClientIp(req: Request, rawPeerIp?: string | null): string {
    const peerIp = (rawPeerIp ?? "").trim() || "local";
    if (!getTrustProxy()) {
        return peerIp;
    }

    const candidates: string[] = [];
    const cfIp = req.headers.get("cf-connecting-ip");
    if (cfIp) candidates.push(cfIp.trim());

    const xff = req.headers.get("x-forwarded-for");
    if (xff) {
        for (const part of xff.split(",")) {
            const trimmed = part.trim();
            if (trimmed) candidates.push(trimmed);
        }
    }

    const realIp = req.headers.get("x-real-ip");
    if (realIp) candidates.push(realIp.trim());

    for (const candidate of candidates) {
        if (isIP(candidate) !== 0) {
            return candidate;
        }
    }
    return peerIp;
}

// Map of SHA-256 token digest -> expiration timestamp (backed by SQLite `sessions`)
const activeSessions = new Map<string, number>();
// Map of client IP -> { count, resetAt }
const loginFailures = new Map<string, { count: number; resetAt: number }>();

// noinspection SqlResolve
const insertSessionStmt = db.prepare(
    "INSERT OR REPLACE INTO sessions (digest, expires_at) VALUES (?, ?)",
);
// noinspection SqlResolve
const deleteSessionStmt = db.prepare("DELETE FROM sessions WHERE digest = ?");
// noinspection SqlResolve
const pruneSessionsStmt = db.prepare(
    "DELETE FROM sessions WHERE expires_at <= ?",
);

{
    const now = Date.now();
    pruneSessionsStmt.run(now);
    // noinspection SqlResolve
    const rows = db
        .query("SELECT digest, expires_at FROM sessions WHERE expires_at > ? ORDER BY expires_at")
        .all(now) as Array<{ digest: string; expires_at: number }>;
    for (const row of rows) {
        activeSessions.set(row.digest, row.expires_at);
    }
}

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
    pruneSessionsStmt.run(now);

    if (activeSessions.size >= MAX_SESSIONS) {
        const oldestKey = activeSessions.keys().next().value;
        if (oldestKey) {
            activeSessions.delete(oldestKey);
            deleteSessionStmt.run(oldestKey);
        }
    }

    const token = randomBytes(32).toString("base64url");
    const digest = sha256Hex(token);
    const expiresAt = now + SESSION_TTL_MS;
    activeSessions.set(digest, expiresAt);
    insertSessionStmt.run(digest, expiresAt);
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
        deleteSessionStmt.run(digest);
        return false;
    }
    return true;
}

export function revokeAdminSession(req: Request): void {
    const token = extractBearerToken(req);
    if (!token) return;
    const digest = sha256Hex(token);
    activeSessions.delete(digest);
    deleteSessionStmt.run(digest);
}
