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

export function makeApi(pool) {
  async function query(sql, ...values) {
    const [result] = await pool.execute(sql, values);
    return result;
  }
  return async function api(request, author) {
    try {
      const path = new URL(request.url).pathname;
      if (path === "/api/directory" && request.method === "GET") {
        const [results] = await query(`SELECT i.metadata,
          (SELECT JSON_ARRAYAGG(JSON_OBJECT(
            'licence',a.licence,'name',a.name,'city',a.district,'address',a.address,
            'min_price',p.min_package_price,'package_count',COALESCE(p.package_count,0),
            'male_pilgrims',COALESCE(p.male_pilgrims,0),'female_pilgrims',COALESCE(p.female_pilgrims,0),
            'past_pilgrims',COALESCE(p.total_historical_pilgrims,0),'past_years',COALESCE(p.past_years_count,0),
            'reviews',COALESCE(r.review_count,0),'rating',r.rating))
           FROM agencies a
           LEFT JOIN agency_profiles p ON p.licence=a.licence
           LEFT JOIN (
             SELECT licence,COUNT(*) AS review_count,ROUND(AVG(overall),1) AS rating
             FROM reviews GROUP BY licence
           ) r ON r.licence=a.licence WHERE a.snapshot=i.snapshot) AS agencies
          FROM imports i WHERE id=1`);
        if (!results)
          return json(
            { error: "Import the directory before opening the site." },
            503,
          );
        const agencies = results.agencies || [];
        agencies.sort((a, b) => a.licence.localeCompare(b.licence));
        return json({ agencies, source: results.metadata });
      }
      const match = path.match(
        /^\/api\/agencies\/([a-zA-Z0-9-]+)(?:\/(reviews|hotels|transport)(?:\/(\d+))?)?$/,
      );
      if (!match) return json({ error: "Page not found." }, 404);
      const [, licence, kind, id] = match;
      const [agency] = await query(
        "SELECT licence,name,address,district AS city,phone,email,source,status FROM agencies a JOIN imports i ON i.snapshot=a.snapshot AND i.id=1 WHERE a.licence=?",
        licence,
      );
      if (!agency)
        return json({ error: "Agency not found in this edition." }, 404);
      if (!kind && request.method === "GET") {
        const identity = author || "";
        const [hotels, transport, reviews, profiles, packages, yearlyStats, demographics] = await Promise.all([
          query(
            "SELECT id,name,city,notes,source,author=? AS mine FROM agency_hotels WHERE licence=? ORDER BY id DESC",
            identity,
            licence,
          ),
          query(
            "SELECT id,name,route,notes,source,author=? AS mine FROM agency_transport WHERE licence=? ORDER BY id DESC",
            identity,
            licence,
          ),
          query(
            "SELECT id,display_name,overall,hotel,transport,comment,updated_at,author=? AS mine FROM reviews WHERE licence=? ORDER BY updated_at DESC,id DESC",
            identity,
            licence,
          ),
          query(
            "SELECT season_label,min_package_price,package_count,male_pilgrims,female_pilgrims,total_historical_pilgrims,past_years_count,lead_summary,owners,staff_count,staff,bank_info FROM agency_profiles WHERE licence=?",
            licence,
          ),
          query(
            "SELECT id,season,title,price,price_display,duration,flight_out,flight_return,makkah_stay,makkah_distance,makkah_meals,makkah_second_stay,madinah_stay,madinah_distance,madinah_meals,mina_meals,mina_category,mina_zone,features FROM agency_packages WHERE licence=? ORDER BY price IS NULL, price ASC, id ASC",
            licence,
          ),
          query(
            "SELECT stat_type,year_label,year_num,pilgrims FROM agency_yearly_stats WHERE licence=? ORDER BY stat_type ASC, year_num ASC, year_label ASC",
            licence,
          ),
          query(
            "SELECT season,category,label,pilgrims,percentage FROM agency_demographics WHERE licence=? ORDER BY season DESC, category ASC, pilgrims DESC",
            licence,
          ),
        ]);
        return json({
          agency,
          profile: profiles[0] || null,
          packages,
          yearly_stats: yearlyStats,
          demographics,
          hotels,
          transport,
          reviews,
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
        const [own] = await query(
          "SELECT 1 FROM " + table + " WHERE id=? AND author=? AND licence=?",
          id,
          author,
          licence,
        );
        if (!own)
          return json({ error: "This entry is unavailable for editing." }, 403);
        if (request.method === "DELETE") {
          await query(
            "DELETE FROM " + table + " WHERE id=? AND author=? AND licence=?",
            id,
            author,
            licence,
          );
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
        await query(
          `INSERT INTO reviews(licence,author,display_name,overall,hotel,transport,comment)
          VALUES (?,?,?,?,?,?,?) AS incoming ON DUPLICATE KEY UPDATE display_name=incoming.display_name,
          overall=incoming.overall, hotel=incoming.hotel, transport=incoming.transport, comment=incoming.comment,
          updated_at=CURRENT_TIMESTAMP`,
          licence,
          author,
          ...values,
        );
      } else {
        const field = kind === "hotels" ? "city" : "route";
        const values = [
          clean(body.name, 140),
          clean(body[field], 180),
          clean(body.notes, 600, false),
        ];
        const statement = id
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
        await query(
          statement,
          ...values,
          ...(id ? [id, author, licence] : [licence, author]),
        );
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
