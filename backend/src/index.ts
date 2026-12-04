import "dotenv/config";
import http from "node:http";
import app from "./app";
import { logger } from "./config/logger";
import { initSentry } from "./config/sentry";
import { initSocketServer } from "./realtime/socket";

initSentry();

const PORT = process.env.PORT || 4000;

const server = http.createServer(app);
initSocketServer(server);

server.listen(PORT, () => {
  logger.info({ port: PORT }, `Server is running on port ${PORT}`);
});