import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { makeApi } from "../server/api.js";
import { createDatabasePool } from "../server/mysql.js";

const pool = createDatabasePool();
const [edition] = await pool.execute("SELECT id FROM imports WHERE id=1");
if (!edition.length)
  throw new Error("Initialize MySQL first with npm run db:init.");
const handleApi = makeApi(pool);
const assets = fileURLToPath(new URL("../public/", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
};
const host = process.env.HOST || "127.0.0.1",
  port = Number(process.env.PORT || 4173);
const proxySecret = process.env.ATLAS_PROXY_SECRET;
const appOrigin = process.env.APP_ORIGIN?.replace(/\/+$/, "");
const csp =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";
const rateBuckets = new Map();

function securityHeaders(isHttps) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": csp,
  };
  if (isHttps)
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  return headers;
}

function isRateLimited(req, isWrite) {
  const now = Date.now();
  if (rateBuckets.size > 5000) {
    for (const [k, entry] of rateBuckets) {
      if (entry.resetAt <= now) rateBuckets.delete(k);
    }
  }
  const forwardedIp =
    appOrigin && typeof req.headers["cf-connecting-ip"] === "string"
      ? req.headers["cf-connecting-ip"].trim()
      : "";
  const clientIp = forwardedIp || req.socket.remoteAddress || "unknown";
  const key = (isWrite ? "w:" : "r:") + clientIp;
  const limit = isWrite ? 20 : 120;
  let bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + 60_000 };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count > limit;
}

function isTrustedProxy(header) {
  if (!proxySecret || !header) return false;
  const actual = Buffer.from(header),
    expected = Buffer.from("Bearer " + proxySecret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
const server = createServer(async (req, res) => {
  try {
    const rawHost = req.headers.host;
    const safeHost =
      typeof rawHost === "string" && /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)
        ? rawHost
        : host + ":" + port;
    const origin = appOrigin || "http://" + safeHost;
    const url = new URL(req.url, origin);
    const secHeaders = securityHeaders(url.protocol === "https:");
    if (!url.pathname.startsWith("/api/")) {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, secHeaders);
        res.end();
        return;
      }
      const pathname = decodeURIComponent(url.pathname);
      const file = resolve(
        assets,
        "." + (pathname === "/" ? "/index.html" : pathname),
      );
      if (!file.startsWith(resolve(assets) + sep) || !types[extname(file)]) {
        res.writeHead(404, secHeaders);
        res.end();
        return;
      }
      let bytes;
      try {
        bytes = await readFile(file);
      } catch {
        res.writeHead(404, secHeaders);
        res.end();
        return;
      }
      res.writeHead(200, {
        ...secHeaders,
        "Content-Type": types[extname(file)],
      });
      res.end(req.method === "HEAD" ? undefined : bytes);
      return;
    }
    const isWrite = ["POST", "PUT", "DELETE"].includes(req.method);
    if (isRateLimited(req, isWrite)) {
      res.writeHead(429, {
        ...secHeaders,
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Retry-After": "60",
      });
      res.end(
        JSON.stringify({
          error: "Too many requests. Please wait a moment and try again.",
        }),
      );
      return;
    }
    let author = null;
    if (proxySecret) {
      // In Sites mode every API call passes through the owner-private front door.
      if (!isTrustedProxy(req.headers.authorization)) {
        res.writeHead(403);
        res.end();
        return;
      }
      const visitor = req.headers["x-atlas-visitor"];
      if (typeof visitor === "string" && visitor.length <= 240)
        author = "visitor:" + visitor;
    } else {
      let token = (req.headers.cookie || "").match(
        /(?:^|;\s*)atlas_session=([a-f0-9]{64})(?:;|$)/,
      )?.[1];
      if (!token) {
        token = randomBytes(32).toString("hex");
        const secure = url.protocol === "https:" ? "; Secure" : "";
        res.setHeader(
          "Set-Cookie",
          "atlas_session=" +
            token +
            "; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000" +
            secure,
        );
      }
      author = "visitor:" + createHash("sha256").update(token).digest("hex");
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 10000) {
        res.writeHead(413);
        res.end();
        return;
      }
      chunks.push(chunk);
    }
    const request = new Request(url, {
      method: req.method,
      headers: req.headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const response = await handleApi(request, author);
    const headers = {
      ...secHeaders,
      ...Object.fromEntries(response.headers),
    };
    const setCookie = res.getHeader("Set-Cookie");
    if (setCookie) headers["Set-Cookie"] = setCookie;
    res.writeHead(response.status, headers);
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error.message);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
server.listen(port, host, () =>
  console.log("Hajj Atlas (MySQL) running at http://" + host + ":" + port),
);
