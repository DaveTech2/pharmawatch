// Serve the dashboard on http://localhost:5177 (run `npm run demo` first).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
const root = new URL("../web/", import.meta.url).pathname;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };
const port = Number(process.env.PORT ?? 5177);
createServer(async (req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  const file = join(root, p.endsWith("/") ? p + "index.html" : p);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  if (!extname(file)) { res.writeHead(301, { location: p + "/" }).end(); return; }
  try { const body = await readFile(file); res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body); }
  catch { res.writeHead(404).end("not found"); }
}).listen(port, () => console.log(`PharmaWatch site: http://localhost:${port}  (dashboard: http://localhost:${port}/demo/)`));
