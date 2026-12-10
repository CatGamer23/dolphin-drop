/**
 * Dolphin Drop server package entrypoint.
 *
 * @packageDocumentation
 */

import {startServer} from "./server/app";
import {DATA_DIR, PORT, resolveAppEnv} from "./server/config";
import {db, optimizeDatabase} from "./server/db/connection";

/**
 * Active Bun HTTP server instance bound to the configured {@link PORT}.
 */
const server = startServer(PORT);
console.log(
    `Dolphin Drop (${resolveAppEnv()}) running on http://localhost:${server.port} [data: ${DATA_DIR}]`,
);

/**
 * Guards against duplicate shutdown runs when multiple termination signals arrive.
 */
let shuttingDown = false;

/**
 * Gracefully stops the HTTP server, optimizes/closes SQLite, and exits cleanly.
 *
 * @param signal - POSIX termination signal name.
 */
async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nReceived ${signal}, shutting down Dolphin Drop...`);
    try {
        await server.stop(true);
    } catch {
        // Ignore stop errors if already closed
    }
    try {
        optimizeDatabase();
        db.close();
    } catch {
        // Ignore close errors during shutdown
    }
    process.exit(0);
}

process.on("SIGINT", () => {
    void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
});
