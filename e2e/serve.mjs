// Serves public/ for the UI tests (wrangler dev does this for the real app), the same job Vite does in the course tutorial repo.
// app.js is instrumented by Istanbul on the way out, so every statement, function and branch
// that runs in the browser bumps a counter in window.__coverage__.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createInstrumenter } from "istanbul-lib-instrument";

const PUBLIC = path.resolve(import.meta.dirname, "..", "public");
const PORT = Number(process.env.PORT ?? 5199);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const instrumenter = createInstrumenter({ coverageGlobalScope: "window", coverageGlobalScopeFunc: false, esModules: true });

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const file = path.join(PUBLIC, url.pathname === "/" ? "index.html" : url.pathname);
  if (!file.startsWith(PUBLIC)) return res.writeHead(403).end();
  try {
    let body = await readFile(file, "utf8");
    if (file.endsWith(".js")) body = instrumenter.instrumentSync(body, file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "text/plain" }).end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(PORT, "127.0.0.1", () => console.log(`serving public/ on http://127.0.0.1:${PORT}`));
