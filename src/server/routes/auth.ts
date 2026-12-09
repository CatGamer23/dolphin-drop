import {
    clearLoginFailures,
    getLoginRetryAfterSec,
    isAdminRequest,
    recordLoginFailure,
    revokeAdminSession,
    verifyAdminLogin,
} from "../auth";
import {jsonError, readJsonBody} from "../http";

/**
 * Maximum accepted JSON payload size in bytes for `POST /api/login`.
 */
const MAX_LOGIN_BODY_BYTES = 4 * 1024;

/**
 * Handles `POST /api/login` by checking rate limits, verifying the admin password, and issuing a token.
 *
 * @param req - Incoming HTTP request with a JSON `{ password }` body.
 * @param clientIp - Resolved client IP address used for rate limiting.
 * @returns A `200` `{ token }` response, `401` on invalid credentials, `413` on oversized payloads, or `429` with `Retry-After` when locked out.
 */
export async function handleLogin(
    req: Request,
    clientIp: string,
): Promise<Response> {
    const retryAfter = getLoginRetryAfterSec(clientIp);
    if (retryAfter > 0) {
        return jsonError(
            `Too many failed attempts. Try again in ${retryAfter}s.`,
            429,
            {"Retry-After": String(retryAfter)},
        );
    }

    const parsed = await readJsonBody(req, MAX_LOGIN_BODY_BYTES);
    if (!parsed.ok && parsed.tooLarge) {
        return parsed.response;
    }

    const rawData = parsed.ok ? parsed.data : null;
    const body = (
        rawData && typeof rawData === "object" && !Array.isArray(rawData)
            ? rawData
            : {}
    ) as {
        /** Candidate administrator password supplied in the JSON request body. */
        password?: unknown;
    };
    const token = verifyAdminLogin(body?.password);
    if (!token) {
        recordLoginFailure(clientIp);
        return jsonError(
            "Incorrect password — please speak with Campus Safety.",
            401,
        );
    }

    clearLoginFailures(clientIp);
    return Response.json({token});
}

/**
 * Handles `GET /api/session` by reporting whether the request's Bearer token is valid.
 *
 * @param req - Incoming HTTP request.
 * @returns A JSON response containing `{ authenticated: boolean }`.
 */
export function handleSession(req: Request): Response {
    return Response.json({authenticated: isAdminRequest(req)});
}

/**
 * Handles `POST /api/logout` by revoking the active Bearer session token if present.
 *
 * @param req - Incoming HTTP request.
 * @returns An empty `204 No Content` response.
 */
export function handleLogout(req: Request): Response {
    revokeAdminSession(req);
    return new Response(null, {status: 204});
}
