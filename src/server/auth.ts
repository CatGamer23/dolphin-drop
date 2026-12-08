import {createHash, randomBytes, timingSafeEqual} from "node:crypto";
import {isIP} from "node:net";
import {getTrustProxy, LOGIN_RATE_WINDOW_MINUTES, MAX_LOGIN_FAILURES, MAX_SESSIONS, SESSION_TTL_HOURS,} from "./config";
import {db} from "./db/connection";

/**
 * Admin session lifetime in milliseconds derived from {@link SESSION_TTL_HOURS}.
 */
const SESSION_TTL_MS = SESSION_TTL_HOURS * 60 * 60 * 1000;

/**
 * Login rate-limiting window in milliseconds derived from {@link LOGIN_RATE_WINDOW_MINUTES}.
 */
const RATE_WINDOW_MS = LOGIN_RATE_WINDOW_MINUTES * 60 * 1000;

/**
 * Resolves the client IP address for login rate limiting.
 *
 * @remarks
 * Proxy forwarding headers (`CF-Connecting-IP`, `X-Forwarded-For`, `X-Real-IP`) are only
 * consulted when `TRUST_PROXY=true`.
 *
 * @param req - Incoming HTTP request.
 * @param rawPeerIp - Socket peer IP address provided by Bun's server, if available.
 * @returns A validated IP address string, or `"local"` when unavailable.
 */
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

/**
 * In-memory map of SHA-256 session token hex digests to expiration timestamps, backed by SQLite `sessions`.
 */
const activeSessions = new Map<string, number>();

/**
 * Per-IP failed login attempt counters and window reset timestamps.
 */
const loginFailures = new Map<string, {
    /** Number of consecutive failed login attempts within the active window. */
    count: number;
    /** Epoch timestamp in milliseconds when the failure window expires. */
    resetAt: number;
}>();

// noinspection SqlResolve
/**
 * Prepared SQLite statement persisting or updating an active session digest.
 */
const insertSessionStmt = db.prepare(
    "INSERT OR REPLACE INTO sessions (digest, expires_at) VALUES (?, ?)",
);

// noinspection SqlResolve
/**
 * Prepared SQLite statement deleting a single session digest.
 */
const deleteSessionStmt = db.prepare("DELETE FROM sessions WHERE digest = ?");

// noinspection SqlResolve
/**
 * Prepared SQLite statement purging expired session records.
 */
const pruneSessionsStmt = db.prepare(
    "DELETE FROM sessions WHERE expires_at <= ?",
);

{
    const now = Date.now();
    pruneSessionsStmt.run(now);
    // noinspection SqlResolve
    const rows = db
        .query("SELECT digest, expires_at FROM sessions WHERE expires_at > ? ORDER BY expires_at")
        .all(now) as Array<{
        /** SHA-256 hex digest of the session token. */
        digest: string;
        /** Session expiration epoch timestamp in milliseconds. */
        expires_at: number;
    }>;
    for (const row of rows) {
        activeSessions.set(row.digest, row.expires_at);
    }
}

/**
 * Reads and trims the configured `ADMIN_PASSWORD` environment variable.
 *
 * @returns The trimmed admin password, or an empty string if unset.
 */
function getConfiguredPassword(): string {
    return (process.env.ADMIN_PASSWORD ?? "").trim();
}

/**
 * Computes a raw SHA-256 digest buffer for a UTF-8 string.
 *
 * @param value - Input string to hash.
 * @returns 32-byte SHA-256 digest buffer.
 */
function sha256(value: string): Buffer {
    return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Computes a lowercase hexadecimal SHA-256 digest for a UTF-8 string.
 *
 * @param value - Input string to hash.
 * @returns 64-character hex digest string.
 */
function sha256Hex(value: string): string {
    return sha256(value).toString("hex");
}

/**
 * Compares two strings in constant time by comparing their fixed-length SHA-256 digests.
 *
 * @param a - First string to compare.
 * @param b - Second string to compare.
 * @returns `true` when both strings produce identical SHA-256 digests.
 */
function safeEqualText(a: string, b: string): boolean {
    return timingSafeEqual(sha256(a), sha256(b));
}

/**
 * Removes expired entries from an in-memory session or rate-limit map.
 *
 * @param map - Map holding expiration timestamps or `{ resetAt }` records.
 * @param now - Current epoch timestamp in milliseconds.
 */
function pruneExpired(
    map: Map<string, number> | Map<string, {
        /** Expiration or window reset epoch timestamp in milliseconds. */
        resetAt: number;
    }>,
    now: number,
): void {
    for (const [key, val] of map) {
        const expiresAt = typeof val === "number" ? val : val.resetAt;
        if (expiresAt <= now) {
            map.delete(key);
        }
    }
}

/**
 * Checks whether a client IP is currently locked out from login attempts.
 *
 * @param ip - Resolved client IP address.
 * @returns Whole seconds remaining in the lockout window, or `0` if not rate-limited.
 */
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

/**
 * Records a failed login attempt for the given client IP address.
 *
 * @param ip - Resolved client IP address.
 */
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

/**
 * Clears any recorded failed login state for the given client IP address.
 *
 * @param ip - Resolved client IP address.
 */
export function clearLoginFailures(ip: string): void {
    loginFailures.delete(ip);
}

/**
 * Validates an admin password and issues a new persisted Bearer session token on success.
 *
 * @remarks
 * Enforces {@link MAX_SESSIONS} by evicting the oldest active session when full, and stores only
 * the SHA-256 digest of the generated 32-byte `base64url` token.
 *
 * @param password - Candidate password supplied in the login payload.
 * @returns A newly issued `base64url` Bearer token, or `null` if authentication fails or is misconfigured.
 */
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

/**
 * Extracts and length-bounds a `Bearer` token from a request's `Authorization` header.
 *
 * @param req - Incoming HTTP request.
 * @returns The trimmed token string if well-formed (`1..128` chars), or `null`.
 */
function extractBearerToken(req: Request): string | null {
    const header = req.headers.get("authorization") ?? "";
    if (!header.startsWith("Bearer ")) return null;
    const token = header.slice(7).trim();
    return token.length > 0 && token.length <= 128 ? token : null;
}

/**
 * Verifies whether an incoming request carries a valid, non-expired admin Bearer token.
 *
 * @param req - Incoming HTTP request.
 * @returns `true` if the Bearer token matches an active non-expired session.
 */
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

/**
 * Revokes the Bearer session token present on the request, if any.
 *
 * @param req - Incoming HTTP request whose active session should be invalidated.
 */
export function revokeAdminSession(req: Request): void {
    const token = extractBearerToken(req);
    if (!token) return;
    const digest = sha256Hex(token);
    activeSessions.delete(digest);
    deleteSessionStmt.run(digest);
}
