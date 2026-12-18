import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import mysql from "mysql2/promise";
import { databaseOptions } from "../server/mysql.js";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const agencies = JSON.parse(await read("data/agencies.json"));
const services = JSON.parse(await read("data/services.json"));
const metadata = JSON.parse(await read("data/source.json"));
let details = {};
try {
  details = JSON.parse(await read("data/agency_details.json"));
} catch {}

const ids = new Set(agencies.map((x) => x.licence));
if (
  !agencies.length ||
  ids.size !== metadata.count ||
  ids.size !== agencies.length
)
  throw new Error("Agency count mismatch.");
const schema = await read("database/schema.sql");
const snapshot = createHash("sha256")
  .update(JSON.stringify([agencies, services, metadata, details]))
  .digest("hex");

function literal(value) {
  if (value == null) return "NULL";
  const text = String(value);
  // Keep the SQL file ASCII so Workbench can read it with a Windows code page.
  // MySQL reconstructs the original UTF-8 text from the hexadecimal bytes.
  if (/[^\x20-\x7e]/.test(text)) {
    return (
      "CONVERT(0x" +
      Buffer.from(text, "utf8").toString("hex") +
      " USING utf8mb4)"
    );
  }
  // The session enables NO_BACKSLASH_ESCAPES for ordinary quoted values.
  return "'" + text.replaceAll("'", "''") + "'";
}

const jsonLit = (value) => (value == null ? "NULL" : literal(JSON.stringify(value)));
const tuples = (rows) =>
  rows.map((row) => "(" + row.map(literal).join(", ") + ")").join(",\n");
const rawTuples = (rows) =>
  rows.map((row) => "(" + row.join(", ") + ")").join(",\n");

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

// Elaborate agency profiles, packages, historical stats, and demographics
queries.push(
  "DELETE FROM agency_packages",
  "DELETE FROM agency_yearly_stats",
  "DELETE FROM agency_demographics",
  "DELETE FROM agency_profiles",
);

const detailRows = Object.values(details).filter((d) => ids.has(d.licence));
for (let offset = 0; offset < detailRows.length; offset += 100) {
  const rows = detailRows.slice(offset, offset + 100).map((d) => [
    literal(d.licence),
    literal(d.season_label),
    d.min_package_price == null ? "NULL" : Number(d.min_package_price),
    Number(d.package_count || 0),
    Number(d.male_pilgrims || 0),
    Number(d.female_pilgrims || 0),
    Number(d.total_historical_pilgrims || 0),
    Number(d.past_years_count || 0),
    jsonLit(d.lead_summary),
    jsonLit(d.owners || []),
    Number(d.staff_count || 0),
    jsonLit(d.staff || []),
    jsonLit(d.bank_info),
  ]);
  queries.push(
    "INSERT INTO agency_profiles (licence,season_label,min_package_price,package_count,male_pilgrims,female_pilgrims,total_historical_pilgrims,past_years_count,lead_summary,owners,staff_count,staff,bank_info) VALUES\n" +
      rawTuples(rows),
  );
}

const packageRows = [];
const yearlyRows = [];
const demoRows = [];
for (const d of detailRows) {
  for (const p of d.packages || []) {
    packageRows.push([
      literal(d.licence),
      literal(p.season || "Hajj 2027"),
      literal(String(p.title || "Hajj Package").slice(0, 255)),
      p.price == null ? "NULL" : Number(p.price),
      literal(String(p.price_display || "").slice(0, 40)),
      literal(p.duration ? String(p.duration).slice(0, 100) : null),
      literal(p.flight_out ? String(p.flight_out).slice(0, 160) : null),
      literal(p.flight_return ? String(p.flight_return).slice(0, 160) : null),
      literal(p.makkah_stay ? String(p.makkah_stay).slice(0, 160) : null),
      literal(p.makkah_distance ? String(p.makkah_distance).slice(0, 100) : null),
      literal(p.makkah_meals ? String(p.makkah_meals).slice(0, 200) : null),
      literal(p.makkah_second_stay ? String(p.makkah_second_stay).slice(0, 160) : null),
      literal(p.madinah_stay ? String(p.madinah_stay).slice(0, 160) : null),
      literal(p.madinah_distance ? String(p.madinah_distance).slice(0, 100) : null),
      literal(p.madinah_meals ? String(p.madinah_meals).slice(0, 200) : null),
      literal(p.mina_meals ? String(p.mina_meals).slice(0, 160) : null),
      literal(p.mina_category ? String(p.mina_category).slice(0, 100) : null),
      literal(p.mina_zone ? String(p.mina_zone).slice(0, 100) : null),
      jsonLit(p.features || []),
    ]);
  }
  const seenYearly = new Set();
  for (const [statType, list] of [
    ["hajj", d.yearly_hajj || []],
    ["prereg", d.yearly_prereg || []],
  ]) {
    for (const y of list) {
      const lbl = String(y.year_label || "").slice(0, 40);
      const k = statType + ":" + lbl;
      if (!lbl || seenYearly.has(k)) continue;
      seenYearly.add(k);
      yearlyRows.push([
        literal(d.licence),
        literal(statType),
        literal(lbl),
        y.year_num == null ? "NULL" : Number(y.year_num),
        Number(y.pilgrims || 0),
      ]);
    }
  }
  const seenDemo = new Set();
  for (const dm of d.demographics || []) {
    const season = String(dm.season || "").slice(0, 60);
    const cat = String(dm.category || "");
    const lbl = String(dm.label || "").slice(0, 160);
    const k = season + ":" + cat + ":" + lbl;
    if (!lbl || seenDemo.has(k)) continue;
    seenDemo.add(k);
    demoRows.push([
      literal(d.licence),
      literal(season),
      literal(cat),
      literal(lbl),
      Number(dm.pilgrims || 0),
      dm.percentage == null ? "NULL" : Number(dm.percentage),
    ]);
  }
}

for (let offset = 0; offset < packageRows.length; offset += 100) {
  queries.push(
    "INSERT INTO agency_packages (licence,season,title,price,price_display,duration,flight_out,flight_return,makkah_stay,makkah_distance,makkah_meals,makkah_second_stay,madinah_stay,madinah_distance,madinah_meals,mina_meals,mina_category,mina_zone,features) VALUES\n" +
      rawTuples(packageRows.slice(offset, offset + 100)),
  );
}
for (let offset = 0; offset < yearlyRows.length; offset += 250) {
  queries.push(
    "INSERT INTO agency_yearly_stats (licence,stat_type,year_label,year_num,pilgrims) VALUES\n" +
      rawTuples(yearlyRows.slice(offset, offset + 250)),
  );
}
for (let offset = 0; offset < demoRows.length; offset += 250) {
  queries.push(
    "INSERT INTO agency_demographics (licence,season,category,label,pilgrims,percentage) VALUES\n" +
      rawTuples(demoRows.slice(offset, offset + 250)),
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
        " districts, " +
        packageRows.length +
        " packages, " +
        yearlyRows.length +
        " yearly stats, and " +
        demoRows.length +
        " demographic rows into MySQL.",
    );
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    await connection.end();
  }
}
