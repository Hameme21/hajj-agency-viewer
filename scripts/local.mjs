import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import "./build.mjs";

const { default: worker } = await import("../dist/server/index.js");
const root = fileURLToPath(new URL("../", import.meta.url));
const exporting = process.argv.includes("--export");
const filename = exporting
  ? path.resolve(
      process.argv[3] || path.join(root, "database", "hajj-atlas.sqlite"),
    )
  : process.env.ATLAS_DB || path.join(root, ".local", "hajj-atlas.sqlite");
if (exporting && existsSync(filename))
  throw new Error(
    "Choose a new export filename to preserve the existing database.",
  );
mkdirSync(path.dirname(filename), { recursive: true });
const sqlite = new DatabaseSync(filename);
sqlite.exec(
  "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;",
);
const journal = JSON.parse(
  readFileSync(path.join(root, "drizzle/meta/_journal.json"), "utf8"),
);
sqlite.exec(
  "CREATE TABLE IF NOT EXISTS local_migrations (tag TEXT PRIMARY KEY)",
);
for (const { tag } of journal.entries) {
  if (sqlite.prepare("SELECT 1 FROM local_migrations WHERE tag=?").get(tag))
    continue;
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    sqlite.exec(readFileSync(path.join(root, "drizzle", tag + ".sql"), "utf8"));
    sqlite.prepare("INSERT INTO local_migrations VALUES (?)").run(tag);
    sqlite.exec("COMMIT");
  } catch (error) {
    sqlite.exec("ROLLBACK");
    throw error;
  }
}
class Query {
  constructor(sql, values = []) {
    this.statement = sqlite.prepare(sql);
    this.values = values;
  }
  bind(...values) {
    this.values = values;
    return this;
  }
  first() {
    return this.statement.get(...this.values) ?? null;
  }
  all() {
    return { results: this.statement.all(...this.values) };
  }
  run() {
    this.statement.run(...this.values);
    return { success: true };
  }
  execute() {
    return this.statement.columns().length ? this.all() : this.run();
  }
}
const DB = {
  prepare: (sql) => new Query(sql),
  batch(commands) {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = commands.map((cmd) => cmd.execute());
      sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  },
};
const port = Number(process.env.PORT || 4173);
const host = "127.0.0.1";
if (exporting) {
  const result = await worker.fetch(
    new Request("http://localhost/api/directory"),
    { DB },
  );
  if (!result.ok) throw new Error("Could not seed the exported database.");
  sqlite.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;");
  sqlite.close();
  console.log("Exported the relational database to " + filename);
  process.exit(0);
}
const server = createServer(async (req, res) => {
  try {
    // A private random browser cookie supplies a stable identity on the loopback demo.
    let token = (req.headers.cookie || "").match(
      /(?:^|;\s*)atlas_session=([a-f0-9]{64})(?:;|$)/,
    )?.[1];
    if (!token) {
      token = randomBytes(32).toString("hex");
      res.setHeader(
        "Set-Cookie",
        "atlas_session=" +
          token +
          "; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000",
      );
    }
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers))
      if (value != null) headers.set(key, String(value));
    headers.set(
      "oai-authenticated-user-id",
      createHash("sha256").update(token).digest("hex"),
    );
    let size = 0;
    const parts = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 10000) {
        res.writeHead(413);
        res.end();
        return;
      }
      parts.push(chunk);
    }
    const request = new Request("http://" + req.headers.host + req.url, {
      method: req.method,
      headers,
      body: parts.length ? Buffer.concat(parts) : undefined,
    });
    const response = await worker.fetch(request, { DB });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    res.writeHead(500);
    res.end("Local server error");
  }
});
server.listen(port, host, () =>
  console.log(
    "Hajj Atlas running at http://" +
      host +
      ":" +
      port +
      "\nSQLite database: " +
      filename,
  ),
);
