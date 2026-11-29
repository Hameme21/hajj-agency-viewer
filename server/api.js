const json = (value, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
class InputError extends Error {}
const clean = (input, limit, required = true) => {
  if (input != null && typeof input !== "string")
    throw new InputError("Enter text in the highlighted fields.");
  const value = (input || "").trim();
  if ((required && !value) || value.length > limit)
    throw new InputError(
      "Complete the required fields and check the text lengths.",
    );
  return value;
};
function rating(value, optional = false) {
  if (optional && (value == null || value === "")) return null;
  if (!Number.isInteger(value) || value < 1 || value > 5)
    throw new InputError("Choose a rating from 1 to 5.");
  return value;
}

export async function importSnapshot(db, rows, snapshot, services) {
  if (
    await db
      .prepare("SELECT 1 FROM imports WHERE snapshot=?")
      .bind(snapshot)
      .first()
  )
    return;
  const commands = [];
  const districts = [...new Set(rows.map((row) => row.city).filter(Boolean))];
  commands.push(
    db
      .prepare("INSERT OR IGNORE INTO districts SELECT value FROM json_each(?)")
      .bind(JSON.stringify(districts)),
  );
  const upsert = `INSERT INTO agencies(licence,name,address,district,phone,email,source,status,snapshot)
    SELECT value->>'$.licence',value->>'$.name',value->>'$.address',value->>'$.city',value->>'$.phone',
      value->>'$.email',value->>'$.source',value->>'$.status',? FROM json_each(?) WHERE true
    ON CONFLICT(licence) DO UPDATE SET name=excluded.name,address=excluded.address,district=excluded.district,
      phone=excluded.phone,email=excluded.email,source=excluded.source,status=excluded.status,snapshot=excluded.snapshot`;
  for (let i = 0; i < rows.length; i += 40) {
    commands.push(
      db.prepare(upsert).bind(snapshot, JSON.stringify(rows.slice(i, i + 40))),
    );
  }
  commands.push(
    db.prepare("DELETE FROM agency_hotels WHERE source IS NOT NULL"),
  );
  commands.push(
    db.prepare("DELETE FROM agency_transport WHERE source IS NOT NULL"),
  );
  const licences = new Set(rows.map((row) => row.licence));
  for (const entry of services.filter((item) => licences.has(item.licence))) {
    const hotel = entry.kind === "hotels";
    const insert = hotel
      ? "INSERT INTO agency_hotels(licence,author,name,city,notes,source) VALUES (?,'package-source',?,?,?,?)"
      : "INSERT INTO agency_transport(licence,author,name,route,notes,source) VALUES (?,'package-source',?,?,?,?)";
    commands.push(
      db
        .prepare(insert)
        .bind(
          entry.licence,
          entry.name,
          hotel ? entry.city : entry.route,
          entry.notes,
          entry.source,
        ),
    );
  }
  commands.push(db.prepare("DELETE FROM imports"));
  commands.push(
    db.prepare("INSERT INTO imports(snapshot) VALUES (?)").bind(snapshot),
  );
  await db.batch(commands);
}

export function makeApi(rows, metadata, snapshot, services) {
  let seed;
  return async function api(request, env, author) {
    const db = env.DB;
    try {
      seed ??= importSnapshot(db, rows, snapshot, services).catch((error) => {
        seed = undefined;
        throw error;
      });
      await seed;
      const path = new URL(request.url).pathname;
      if (path === "/api/directory" && request.method === "GET") {
        const { results } = await db
          .prepare(
            `SELECT a.licence,a.name,a.district AS city,a.address,
          COUNT(r.id) AS reviews,ROUND(AVG(r.overall),1) AS rating FROM agencies a
          LEFT JOIN reviews r ON a.licence=r.licence WHERE a.snapshot=?
          GROUP BY a.licence ORDER BY a.licence`,
          )
          .bind(snapshot)
          .all();
        return json({ agencies: results, source: metadata });
      }
      const match = path.match(
        /^\/api\/agencies\/([a-zA-Z0-9-]+)(?:\/(reviews|hotels|transport)(?:\/(\d+))?)?$/,
      );
      if (!match) return json({ error: "Page not found." }, 404);
      const [, licence, kind, id] = match;
      const agency = await db
        .prepare(
          "SELECT licence,name,address,district AS city,phone,email,source,status FROM agencies WHERE licence=? AND snapshot=?",
        )
        .bind(licence, snapshot)
        .first();
      if (!agency)
        return json({ error: "Agency not found in this edition." }, 404);
      if (!kind && request.method === "GET") {
        const items = await db.batch([
          db
            .prepare(
              "SELECT id,name,city,notes,source,author=? AS mine FROM agency_hotels WHERE licence=? ORDER BY id DESC",
            )
            .bind(author || "", licence),
          db
            .prepare(
              "SELECT id,name,route,notes,source,author=? AS mine FROM agency_transport WHERE licence=? ORDER BY id DESC",
            )
            .bind(author || "", licence),
          db
            .prepare(
              "SELECT id,display_name,overall,hotel,transport,comment,updated_at,author=? AS mine FROM reviews WHERE licence=? ORDER BY updated_at DESC,id DESC",
            )
            .bind(author || "", licence),
        ]);
        return json({
          agency,
          hotels: items[0].results,
          transport: items[1].results,
          reviews: items[2].results,
        });
      }
      if (!kind || !["POST", "PUT", "DELETE"].includes(request.method))
        return json({ error: "Unsupported operation." }, 405);
      if (
        request.headers.get("Origin") &&
        request.headers.get("Origin") !== new URL(request.url).origin
      )
        return json({ error: "Open the form on this site." }, 403);
      if (!author)
        return json({ error: "Sign in to add or edit a contribution." }, 401);
      if (Number(request.headers.get("Content-Length")) > 10000)
        return json({ error: "Entry is too large." }, 413);
      const table = {
        hotels: "agency_hotels",
        transport: "agency_transport",
        reviews: "reviews",
      }[kind];
      if (id) {
        const own = await db
          .prepare(
            "SELECT 1 FROM " + table + " WHERE id=? AND author=? AND licence=?",
          )
          .bind(id, author, licence)
          .first();
        if (!own)
          return json({ error: "This entry is unavailable for editing." }, 403);
        if (request.method === "DELETE") {
          await db
            .prepare(
              "DELETE FROM " + table + " WHERE id=? AND author=? AND licence=?",
            )
            .bind(id, author, licence)
            .run();
          return json({ ok: true });
        }
      }
      if (id ? request.method !== "PUT" : request.method !== "POST")
        return json({ error: "Unsupported operation." }, 405);
      if (!request.headers.get("content-type")?.includes("application/json"))
        return json({ error: "Use a JSON form submission." }, 415);
      const raw = await request.text();
      if (raw.length > 10000)
        return json({ error: "Entry is too large." }, 413);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        throw new InputError("Invalid form submission.");
      }
      if (!body || typeof body !== "object" || Array.isArray(body))
        throw new InputError("Invalid form submission.");
      if (kind === "reviews") {
        const values = [
          clean(body.display_name, 60),
          rating(body.overall),
          rating(body.hotel, true),
          rating(body.transport, true),
          clean(body.comment, 1400),
        ];
        await db
          .prepare(
            `INSERT INTO reviews(licence,author,display_name,overall,hotel,transport,comment) VALUES (?,?,?,?,?,?,?)
          ON CONFLICT(licence,author) DO UPDATE SET display_name=excluded.display_name,overall=excluded.overall,
          hotel=excluded.hotel,transport=excluded.transport,comment=excluded.comment,updated_at=CURRENT_TIMESTAMP`,
          )
          .bind(licence, author, ...values)
          .run();
      } else {
        const field = kind === "hotels" ? "city" : "route";
        const values = [
          clean(body.name, 140),
          clean(body[field], 180),
          clean(body.notes, 600, false),
        ];
        const query = id
          ? "UPDATE " +
            table +
            " SET name=?, " +
            field +
            "=?, notes=? WHERE id=? AND author=? AND licence=?"
          : "INSERT INTO " +
            table +
            " (name," +
            field +
            ",notes,licence,author) VALUES (?,?,?,?,?)";
        await db
          .prepare(query)
          .bind(...values, ...(id ? [id, author, licence] : [licence, author]))
          .run();
      }
      return json({ ok: true }, id ? 200 : 201);
    } catch (error) {
      if (error instanceof InputError)
        return json({ error: error.message }, 400);
      console.error(error);
      return json(
        { error: "The database is temporarily unavailable. Please try again." },
        503,
      );
    }
  };
}
