import { createApp } from "./app.ts";
import { loadEnv } from "./env.ts";

const env = loadEnv();
const app = createApp(env);

app.server.listen(env.port, env.host, () => {
  console.log(`auth-service listening on http://${env.host}:${env.port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}
