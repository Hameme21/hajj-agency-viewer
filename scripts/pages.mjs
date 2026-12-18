import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = path.join(root, "_site");

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(path.join(root, "public"), out, { recursive: true });
await mkdir(path.join(out, "data", "profiles"), { recursive: true });

for (const name of ["agencies.json", "services.json", "source.json"]) {
  await cp(path.join(root, "data", name), path.join(out, "data", name));
}

try {
  const rawDetails = await readFile(path.join(root, "data", "agency_details.json"), "utf8");
  const details = JSON.parse(rawDetails);
  await Promise.all(
    Object.entries(details).map(([licence, detail]) =>
      writeFile(
        path.join(out, "data", "profiles", licence + ".json"),
        JSON.stringify(detail),
        "utf8",
      ),
    ),
  );
} catch {}

await writeFile(path.join(out, ".nojekyll"), "");

const shim = `(() => {
  const realFetch = window.fetch.bind(window);
  const STORAGE_KEY = "atlas.static.contributions.v1";
  let seedPromise = null;
  const profileCache = new Map();

  class InputError extends Error {}

  function clean(input, limit, required = true) {
    if (input != null && typeof input !== "string") {
      throw new InputError("Enter text in the highlighted fields.");
    }
    const value = (input || "").trim();
    if ((required && !value) || value.length > limit) {
      throw new InputError("Complete the required fields and check the text lengths.");
    }
    return value;
  }

  function rating(value, optional = false) {
    if (optional && (value == null || value === "")) return null;
    if (!Number.isInteger(value) || value < 1 || value > 5) {
      throw new InputError("Choose a rating from 1 to 5.");
    }
    return value;
  }

  function readStore() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return {
        nextId: Number.isInteger(parsed.nextId) && parsed.nextId > 0 ? parsed.nextId : 1,
        hotels: Array.isArray(parsed.hotels) ? parsed.hotels : [],
        transport: Array.isArray(parsed.transport) ? parsed.transport : [],
        reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      };
    } catch {
      return { nextId: 1, hotels: [], transport: [], reviews: [] };
    }
  }

  function writeStore(store) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {}
  }

  async function loadSeed() {
    if (!seedPromise) {
      seedPromise = Promise.all([
        realFetch("./data/agencies.json").then((r) => r.json()),
        realFetch("./data/services.json").then((r) => r.json()),
        realFetch("./data/source.json").then((r) => r.json()),
      ]).then(([agencies, services, source]) => ({ agencies, services, source }));
    }
    return seedPromise;
  }

  async function loadDetail(licence) {
    if (!profileCache.has(licence)) {
      const p = realFetch("./data/profiles/" + encodeURIComponent(licence) + ".json")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      profileCache.set(licence, p);
    }
    return profileCache.get(licence);
  }

  function jsonResponse(value, status = 200) {
    return new Response(JSON.stringify(value), {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  }

  async function handleStaticApi(pathname, init = {}) {
    try {
      const method = (init.method || "GET").toUpperCase();
      const { agencies, services, source } = await loadSeed();
      const store = readStore();

      if (pathname === "/api/directory" && method === "GET") {
        const stats = new Map();
        for (const r of store.reviews) {
          const entry = stats.get(r.licence) || { count: 0, sum: 0 };
          entry.count += 1;
          entry.sum += r.overall;
          stats.set(r.licence, entry);
        }
        const list = agencies
          .map((a) => {
            const s = stats.get(a.licence);
            return {
              ...a,
              reviews: s ? s.count : 0,
              rating: s ? Number((s.sum / s.count).toFixed(1)) : null,
            };
          })
          .sort((a, b) => a.licence.localeCompare(b.licence));
        return jsonResponse({ agencies: list, source });
      }

      const match = pathname.match(
        /^\\/api\\/agencies\\/([a-zA-Z0-9-]+)(?:\\/(reviews|hotels|transport)(?:\\/(\\d+))?)?$/,
      );
      if (!match) return jsonResponse({ error: "Page not found." }, 404);
      const [, licence, kind, idStr] = match;
      const agency = agencies.find((a) => a.licence === licence);
      if (!agency) return jsonResponse({ error: "Agency not found in this edition." }, 404);

      if (!kind && method === "GET") {
        const extra = await loadDetail(licence);
        const mineHotels = store.hotels
          .filter((x) => x.licence === licence)
          .map((x) => ({ ...x, mine: true }))
          .sort((a, b) => b.id - a.id);
        const seedHotels = services
          .filter((x) => x.licence === licence && x.kind === "hotels")
          .map((x, idx) => ({
            id: -(idx + 1),
            name: x.name,
            city: x.city,
            notes: x.notes,
            source: x.source,
            mine: false,
          }));
        const mineTransport = store.transport
          .filter((x) => x.licence === licence)
          .map((x) => ({ ...x, mine: true }))
          .sort((a, b) => b.id - a.id);
        const seedTransport = services
          .filter((x) => x.licence === licence && x.kind === "transport")
          .map((x, idx) => ({
            id: -(idx + 1),
            name: x.name,
            route: x.route,
            notes: x.notes,
            source: x.source,
            mine: false,
          }));
        const reviews = store.reviews
          .filter((x) => x.licence === licence)
          .map((x) => ({ ...x, mine: true }))
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id);
        const yearlyStats = [];
        if (extra) {
          for (const y of extra.yearly_hajj || []) {
            yearlyStats.push({ stat_type: "hajj", ...y });
          }
          for (const y of extra.yearly_prereg || []) {
            yearlyStats.push({ stat_type: "prereg", ...y });
          }
        }
        return jsonResponse({
          agency,
          profile: extra
            ? {
                season_label: extra.season_label,
                min_package_price: extra.min_package_price,
                package_count: extra.package_count,
                male_pilgrims: extra.male_pilgrims,
                female_pilgrims: extra.female_pilgrims,
                total_historical_pilgrims: extra.total_historical_pilgrims,
                past_years_count: extra.past_years_count,
                lead_summary: extra.lead_summary,
                owners: extra.owners,
                staff_count: extra.staff_count,
                staff: extra.staff,
                bank_info: extra.bank_info,
              }
            : null,
          packages: (extra?.packages || []).slice().sort((a, b) => (a.price ?? 1e12) - (b.price ?? 1e12)),
          yearly_stats: yearlyStats,
          demographics: extra?.demographics || [],
          hotels: [...mineHotels, ...seedHotels],
          transport: [...mineTransport, ...seedTransport],
          reviews,
        });
      }

      if (!kind || !["POST", "PUT", "DELETE"].includes(method)) {
        return jsonResponse({ error: "Unsupported operation." }, 405);
      }

      const id = idStr ? Number(idStr) : null;
      if (id != null) {
        const idx = store[kind].findIndex((x) => x.id === id && x.licence === licence);
        if (idx === -1) {
          return jsonResponse({ error: "This entry is unavailable for editing." }, 403);
        }
        if (method === "DELETE") {
          store[kind].splice(idx, 1);
          writeStore(store);
          return jsonResponse({ ok: true });
        }
      }

      if (id != null ? method !== "PUT" : method !== "POST") {
        return jsonResponse({ error: "Unsupported operation." }, 405);
      }

      const raw = typeof init.body === "string" ? init.body : "";
      if (raw.length > 10000) return jsonResponse({ error: "Entry is too large." }, 413);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        throw new InputError("Invalid form submission.");
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new InputError("Invalid form submission.");
      }

      if (kind === "reviews") {
        const item = {
          display_name: clean(body.display_name, 60),
          overall: rating(body.overall),
          hotel: rating(body.hotel, true),
          transport: rating(body.transport, true),
          comment: clean(body.comment, 1400),
          updated_at: new Date().toISOString().slice(0, 19).replace("T", " "),
        };
        const existing = store.reviews.find((x) => x.licence === licence);
        if (existing) {
          Object.assign(existing, item);
        } else {
          store.reviews.push({ id: store.nextId++, licence, ...item });
        }
      } else {
        const field = kind === "hotels" ? "city" : "route";
        const item = {
          name: clean(body.name, 140),
          [field]: clean(body[field], 180),
          notes: clean(body.notes, 600, false),
          source: null,
        };
        if (id != null) {
          const existing = store[kind].find((x) => x.id === id && x.licence === licence);
          Object.assign(existing, item);
        } else {
          store[kind].push({ id: store.nextId++, licence, ...item });
        }
      }

      writeStore(store);
      return jsonResponse({ ok: true }, id != null ? 200 : 201);
    } catch (error) {
      if (error instanceof InputError) return jsonResponse({ error: error.message }, 400);
      return jsonResponse({ error: "Unable to process request." }, 500);
    }
  }

  window.fetch = function patchedFetch(input, init) {
    const raw = typeof input === "string" ? input : input?.url || "";
    if (raw.startsWith("/api/")) {
      return handleStaticApi(raw, init);
    }
    return realFetch(input, init);
  };
})();
`;

await writeFile(path.join(out, "pages-shim.js"), shim, "utf8");

const indexHtml = (await readFile(path.join(out, "index.html"), "utf8"))
  .replaceAll('href="/mark.svg"', 'href="./mark.svg"')
  .replaceAll('src="/mark.svg"', 'src="./mark.svg"')
  .replaceAll('href="/styles.css"', 'href="./styles.css"')
  .replace(
    '<script type="module" src="/app.js"></script>',
    '<script src="./pages-shim.js"></script>\n    <script type="module" src="./app.js"></script>',
  );
await writeFile(path.join(out, "index.html"), indexHtml, "utf8");

const stylesCss = (await readFile(path.join(out, "styles.css"), "utf8"))
  .replaceAll('url("/fonts/', 'url("./fonts/')
  .replaceAll('url("/images/', 'url("./images/');
await writeFile(path.join(out, "styles.css"), stylesCss, "utf8");

const appJs = (await readFile(path.join(out, "app.js"), "utf8")).replaceAll(
  'src="/images/architecture-',
  'src="./images/architecture-',
);
await writeFile(path.join(out, "app.js"), appJs, "utf8");

console.log("Built static GitHub Pages site in _site/");
