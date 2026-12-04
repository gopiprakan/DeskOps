import "dotenv/config";
import http from "node:http";
import app from "./app";
import { initSocketServer } from "./realtime/socket";

const PORT = process.env.PORT || 4000;

const server = http.createServer(app);
initSocketServer(server);

server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});