/** Serves the pages and the API on this computer, without a Vercel account. */
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const port = Number(process.env.PORT) || 3000;
const config = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8"));
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

function send(res, status, type, body) {
  for (const { key, value } of config.headers.at(-1).headers) res.setHeader(key, value);
  res.writeHead(status, { "Content-Type": type });
  res.end(body);
}

async function api(name, url, req, res) {
  if (!/^[a-z]+$/.test(name) || !existsSync(join(root, "api", `${name}.js`))) {
    return send(res, 404, "text/plain", "Not found");
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  req.query = Object.fromEntries(url.searchParams);
  req.body = raw;
  res.status = (code) => Object.assign(res, { statusCode: code });
  res.json = (data) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(data));
  };
  res.send = (text) => res.end(text);
  const { default: handler } = await import(`../api/${name}.js`);
  return handler(req, res);
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    const short = url.pathname.match(/^\/s\/([^/]+)$/);
    if (short) url.searchParams.set("id", short[1]);
    if (short || url.pathname.startsWith("/api/")) {
      return await api(short ? "go" : url.pathname.slice(5), url, req, res);
    }
    const path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
    const page = path.endsWith("/") ? `${path}index.html` : extname(path) ? path : `${path}.html`;
    const file = join(root, "public", page);
    if (!existsSync(file)) return send(res, 404, "text/plain", "Not found");
    return send(res, 200, TYPES[extname(file)] || "application/octet-stream", readFileSync(file));
  } catch (error) {
    console.error(error);
    if (!res.headersSent) send(res, 500, "text/plain", "Server error");
  }
}).listen(port, () => console.log(`Profile Read is running at http://localhost:${port}`));
