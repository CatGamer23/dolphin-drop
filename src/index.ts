import {startServer} from "./server/app";
import {DATA_DIR, PORT, resolveAppEnv} from "./server/config";

const server = startServer(PORT);
console.log(
    `Dolphin Drop (${resolveAppEnv()}) running on http://localhost:${server.port} [data: ${DATA_DIR}]`,
);
