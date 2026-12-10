import { buildApp } from "./app.ts";

const app = buildApp({ logger: true });
// ponytail: host e porta fixos; feature/config-and-startup troca por config (BR-26)
await app.listen({ host: "127.0.0.1", port: 3000 });
