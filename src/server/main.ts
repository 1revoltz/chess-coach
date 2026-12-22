import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { App, type AppOptions } from "./app.js";
import { loadConfig, ROOT } from "./config.js";
import { Store } from "./db.js";

const envFile = path.join(ROOT, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const dev = process.argv.includes("--dev");
const config = loadConfig();
const store = new Store(path.join(config.dataDir, "chess-coach.sqlite"));
const options: AppOptions = { config, store };

if (dev) {
  const { createServer } = await import("vite");
  const vite = await createServer({
    configFile: path.join(ROOT, "vite.config.ts"),
    root: path.join(ROOT, "src", "web"),
    server: { middlewareMode: true, ws: { host: "127.0.0.1" } },
  });
  options.webHandler = (request, response) => vite.middlewares(request, response);
}

const app = new App(options);

try {
  const port = await app.listen();
  const url = `http://127.0.0.1:${port}`;
  console.log(`Chess Coach at ${url} (Ctrl+C to quit)`);
  if (!dev && !process.argv.includes("--no-open")) openBrowser(url);
} catch (error) {
  const inUse = (error as NodeJS.ErrnoException).code === "EADDRINUSE";
  console.error(
    inUse
      ? `Port ${config.port} is already in use. Close the other Chess Coach or set PORT in the .env file.`
      : error,
  );
  process.exit(1);
}

let closing = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    void app.close().then(() => {
      store.close();
      process.exit(0);
    });
  });
}

function openBrowser(url: string) {
  const command =
    process.platform === "win32" ? "explorer.exe" : process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(command, [url], { stdio: "ignore", detached: true });
  child.on("error", () => undefined);
  child.unref();
}
