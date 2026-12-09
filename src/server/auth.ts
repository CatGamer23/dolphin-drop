import {createHash, randomBytes, timingSafeEqual} from "node:crypto";
import {isIP} from "node:net";
import {
    getTrustProxyMode,
    LOGIN_RATE_WINDOW_MINUTES,
    MAX_LOGIN_FAILURES,
    MAX_SESSIONS,
    SESSION_TTL_HOURS,
} from "./config";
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
 * Maximum number of tracked per-IP rate-limit entries kept in memory simultaneously.
 */
const MAX_LOGIN_FAILURE_ENTRIES = 4096;

/**
 * Resolves the client IP address for login rate limiting.
 *
 * @remarks
 * - When `TRUST_PROXY` is unset or `"false"`, all forwarding headers are ignored.
 * - When `TRUST_PROXY=true`, `X-Real-IP` is preferred and `X-Forwarded-For` is parsed from the
 *   rightmost valid IP (preventing client-prepended header spoofing); `CF-Connecting-IP` is ignored.
 * - When `TRUST_PROXY=cloudflare`, `CF-Connecting-IP` is checked first, then `X-Real-IP`, then
 *   the rightmost valid IP in `X-Forwarded-For`.
 *
 * @param req - Incoming HTTP request.
 * @param rawPeerIp - Socket peer IP address provided by Bun's server, if available.
 * @returns A validated IP address string, or `"local"` when unavailable.
 */
export function resolveClientIp(req: Request, rawPeerIp?: string | null): string {
    const peerIp = (rawPeerIp ?? "").trim() || "local";
    const mode = getTrustProxyMode();
    if (mode === "off") {
        return peerIp;
    }

    const candidates: string[] = [];
    if (mode === "cloudflare") {
        const cfIp = req.headers.get("cf-connecting-ip");
        if (cfIp) candidates.push(cfIp.trim());
    }

    const realIp = req.headers.get("x-real-ip");
    if (realIp) candidates.push(realIp.trim());

    const xff = req.headers.get("x-forwarded-for");
    if (xff) {
        const parts = xff.split(",");
        for (let i = parts.length - 1; i >= 0; i--) {
            const trimmed = parts[i]?.trim();
            if (trimmed) candidates.push(trimmed);
        }
    }

    for (const candidate of candidates) {
        if (isIP(candidate) !== 0) {
            return candidate;
        }
    }
    return peerIp;
}

/**
 * Stored metadata for an active authenticated admin session.
 */
interface SessionEntry {
    /** Session expiration epoch timestamp in milliseconds. */
    expiresAt: number;
    /** SHA-256 hex digest of the `ADMIN_PASSWORD` active when the session was issued. */
    pwHash: string;
}

/**
 * In-memory map of SHA-256 session token hex digests to session metadata, backed by SQLite `sessions`.
 */
const activeSessions = new Map<string, SessionEntry>();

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
    "INSERT OR REPLACE INTO sessions (digest, expires_at, pw_hash) VALUES (?, ?, ?)",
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
        .query("SELECT digest, expires_at, pw_hash FROM sessions WHERE expires_at > ? ORDER BY expires_at")
        .all(now) as Array<{
        /** SHA-256 hex digest of the session token. */
        digest: string;
        /** Session expiration epoch timestamp in milliseconds. */
        expires_at: number;
        /** SHA-256 hex digest of the password used to create the session. */
        pw_hash: string;
    }>;
    for (const row of rows) {
        if (row.pw_hash) {
            activeSessions.set(row.digest, {
                expiresAt: row.expires_at,
                pwHash: row.pw_hash,
            });
        }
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
 * @param map - Map holding {@link SessionEntry} or `{ resetAt }` records.
 * @param now - Current epoch timestamp in milliseconds.
 */
function pruneExpired(
    map: Map<string, SessionEntry> | Map<string, {
        /** Expiration or window reset epoch timestamp in milliseconds. */
        resetAt: number;
    }>,
    now: number,
): void {
    for (const [key, val] of map) {
        const expiresAt = "expiresAt" in val ? val.expiresAt : val.resetAt;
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
 * @remarks
 * Prunes expired entries when exceeding 256 records and bounds active entries at
 * {@link MAX_LOGIN_FAILURE_ENTRIES} by evicting the oldest IP entry.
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
        if (!entry && loginFailures.size >= MAX_LOGIN_FAILURE_ENTRIES) {
            const oldestIp = loginFailures.keys().next().value;
            if (oldestIp !== undefined) {
                loginFailures.delete(oldestIp);
            }
        }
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
 * Enforces {@link MAX_SESSIONS} by evicting the oldest active session when full, stores only
 * the SHA-256 digest of the generated 32-byte `base64url` token, and binds the session to a
 * SHA-256 digest of `ADMIN_PASSWORD` so password rotation invalidates existing sessions.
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
    const pwHash = sha256Hex(configured);
    const expiresAt = now + SESSION_TTL_MS;
    activeSessions.set(digest, {expiresAt, pwHash});
    insertSessionStmt.run(digest, expiresAt, pwHash);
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
 * @remarks
 * Rejects and purges sessions whose token has expired or whose recorded `pw_hash` no longer
 * matches the currently configured `ADMIN_PASSWORD`.
 *
 * @param req - Incoming HTTP request.
 * @returns `true` if the Bearer token matches an active non-expired session for the current `ADMIN_PASSWORD`.
 */
export function isAdminRequest(req: Request): boolean {
    const configured = getConfiguredPassword();
    if (!configured) return false;

    const token = extractBearerToken(req);
    if (!token) return false;

    const digest = sha256Hex(token);
    const entry = activeSessions.get(digest);
    if (!entry) return false;

    if (entry.expiresAt <= Date.now() || !safeEqualText(entry.pwHash, sha256Hex(configured))) {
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
