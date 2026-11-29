import {
  readFile,
  writeFile,
  mkdir,
  readdir,
  copyFile,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFile(path.join(project, file), "utf8");
const rows = JSON.parse(await read("data/agencies.json"));
const meta = JSON.parse(await read("data/source.json"));
const services = JSON.parse(await read("data/services.json"));
const ids = new Set(rows.map((row) => row.licence));
if (ids.size !== rows.length || rows.length !== meta.count || !rows.length)
  throw new Error("Agency totals do not match the source metadata.");
const hash = createHash("sha256")
  .update(JSON.stringify([rows, meta, services]))
  .digest("hex");
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
const assets = {};
async function collect(relative = "") {
  const directory = path.join(project, "public", relative);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const key = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) {
      await collect(key);
      continue;
    }
    const bytes = await readFile(path.join(directory, entry.name));
    const type = types[path.extname(key)];
    if (!type) throw new Error("Unknown asset type " + key);
    assets["/" + key] = [type, bytes.toString("base64")];
  }
}
await collect();
const server = await read("server/api.js");
const worker =
  server +
  "\nconst assets=" +
  JSON.stringify(assets) +
  ";\nconst handleApi=makeApi(" +
  [rows, meta, hash, services].map((x) => JSON.stringify(x)).join(",") +
  ");\n" +
  (await read("server/worker.js"));
await mkdir(path.join(project, "dist/server"), { recursive: true });
await mkdir(path.join(project, "dist/.openai"), { recursive: true });
await copyFile(
  path.join(project, ".openai/hosting.json"),
  path.join(project, "dist/.openai/hosting.json"),
);
await writeFile(path.join(project, "dist/server/index.js"), worker);
console.log(
  "Built " +
    rows.length +
    " agency profiles and " +
    services.length +
    " package records in " +
    Math.round(Buffer.byteLength(worker) / 1024) +
    " KB.",
);
