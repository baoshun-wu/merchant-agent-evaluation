import { config } from "./config";
import { createServer } from "./server";
const app = createServer();
await app.listen({ port: config.port, host: config.host });
