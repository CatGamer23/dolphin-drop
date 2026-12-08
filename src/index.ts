/**
 * Dolphin Drop server package entrypoint.
 *
 * @packageDocumentation
 */

import {startServer} from "./server/app";
import {DATA_DIR, PORT, resolveAppEnv} from "./server/config";

/**
 * Active Bun HTTP server instance bound to the configured {@link PORT}.
 */
const server = startServer(PORT);
console.log(
    `Dolphin Drop (${resolveAppEnv()}) running on http://localhost:${server.port} [data: ${DATA_DIR}]`,
);
