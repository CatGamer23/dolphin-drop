import { PORT, resolveAppEnv } from "./server/config";
import { DATA_DIR } from "./server/db";
import { startServer } from "./server/app";

const server = startServer(PORT);
console.log(
  `Dolphin Drop (${resolveAppEnv()}) running on http://localhost:${server.port} [data: ${DATA_DIR}]`,
);
