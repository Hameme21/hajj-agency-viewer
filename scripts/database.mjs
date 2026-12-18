import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import mysql from "mysql2/promise";
import { databaseOptions } from "../server/mysql.js";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const agencies = JSON.parse(await read("data/agencies.json"));
const services = JSON.parse(await read("data/services.json"));
const metadata = JSON.parse(await read("data/source.json"));
const ids = new Set(agencies.map((x) => x.licence));
if (
  !agencies.length ||
  ids.size !== metadata.count ||
  ids.size !== agencies.length
)
  throw new Error("Agency count mismatch.");
const schema = await read("database/schema.sql");
const snapshot = createHash("sha256")
  .update(JSON.stringify([agencies, services, metadata]))
  .digest("hex");
function literal(value) {
  if (value == null) return "NULL";
  const text = String(value);
  // Keep the SQL file ASCII so Workbench can read it with a Windows code page.
  // MySQL reconstructs the original UTF-8 text from the hexadecimal bytes.
  if (/[^\x20-\x7e]/.test(text)) {
    return "CONVERT(0x" + Buffer.from(text, "utf8").toString("hex") + " USING utf8mb4)";
  }
  // The session enables NO_BACKSLASH_ESCAPES for ordinary quoted values.
  return "'" + text.replaceAll("'", "''") + "'";
}
const tuples = (rows) =>
  rows.map((row) => "(" + row.map(literal).join(", ") + ")").join(",\n");
const queries = [
  "SET NAMES utf8mb4",
  "SET @atlas_previous_mode = @@SESSION.sql_mode",
  "SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@SESSION.sql_mode, ''), 'NO_BACKSLASH_ESCAPES')",
  schema.trim().replace(/;$/, ""),
  "START TRANSACTION",
  // Updating this single edition row serializes concurrent imports until commit.
  "INSERT INTO imports (id,snapshot,metadata) VALUES (1," +
    literal(snapshot) +
    "," +
    literal(JSON.stringify(metadata)) +
    ") AS incoming ON DUPLICATE KEY UPDATE snapshot=incoming.snapshot, metadata=incoming.metadata",
];
const districts = [
  ...new Set(agencies.map((x) => x.city).filter(Boolean)),
].sort();
queries.push(
  "INSERT INTO districts(name) VALUES\n" +
    tuples(districts.map((d) => [d])) +
    " AS incoming ON DUPLICATE KEY UPDATE name=incoming.name",
);
const columns = [
  "licence",
  "name",
  "address",
  "district",
  "phone",
  "email",
  "source",
  "status",
  "snapshot",
];
for (let offset = 0; offset < agencies.length; offset += 100) {
  const rows = agencies
    .slice(offset, offset + 100)
    .map((a) => [
      a.licence,
      a.name,
      a.address,
      a.city,
      a.phone,
      a.email,
      a.source,
      a.status,
      snapshot,
    ]);
  queries.push(
    "INSERT INTO agencies (" +
      columns.join(", ") +
      ") VALUES\n" +
      tuples(rows) +
      " AS incoming\nON DUPLICATE KEY UPDATE " +
      columns
        .slice(1)
        .map((k) => k + "=incoming." + k)
        .join(", "),
  );
}
for (const [kind, table, place] of [
  ["hotels", "agency_hotels", "city"],
  ["transport", "agency_transport", "route"],
]) {
  queries.push(
    "DELETE FROM " +
      table +
      " WHERE source IS NOT NULL AND author='package-source'",
  );
  const records = services.filter((x) => x.kind === kind && ids.has(x.licence));
  if (records.length)
    queries.push(
      "INSERT INTO " +
        table +
        " (licence,author,name," +
        place +
        ",notes,source) VALUES\n" +
        tuples(
          records.map((x) => [
            x.licence,
            "package-source",
            x.name,
            x[place],
            x.notes,
            x.source,
          ]),
        ),
    );
}
queries.push("COMMIT", "SET SESSION sql_mode=@atlas_previous_mode");
const script = queries.join(";\n\n") + ";\n";
if (process.argv.includes("--export")) {
  const header =
    "-- Open this file in MySQL Workbench and execute the complete script.\n-- Unicode values are encoded as UTF-8 hex and restored during import.\nCREATE DATABASE IF NOT EXISTS hajj_atlas CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;\nUSE hajj_atlas;\n\n";
  await writeFile(new URL("database/hajj_atlas.sql", root), header + script);
  console.log(
    "Created database/hajj_atlas.sql with " + agencies.length + " agencies.",
  );
} else {
  // Multi-statements are enabled only on this dedicated connection for trusted import SQL.
  const connection = await mysql.createConnection({
    ...databaseOptions(),
    multipleStatements: true,
  });
  try {
    await connection.query(script);
    console.log(
      "Loaded " +
        agencies.length +
        " agencies, " +
        districts.length +
        " districts and " +
        services.filter((s) => ids.has(s.licence)).length +
        " sourced arrangements into MySQL.",
    );
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    await connection.end();
  }
}
