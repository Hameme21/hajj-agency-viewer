import { icon, hydrate } from "./icons.js";

const $ = (id) => document.getElementById(id);
const e = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const isHttp = (url) => /^https?:\/\//i.test(url || "");

function parseJson(val, fallback = null) {
  if (val == null) return fallback;
  if (typeof val === "string") {
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }
  return val;
}

function formatMoney(n) {
  if (n == null || Number.isNaN(Number(n))) return "";
  return "৳" + Math.round(Number(n)).toLocaleString("en-US");
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString("en-US");
}

function stored(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function remember(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

let agencies = [],
  meta = {},
  page = 1,
  loaded = false,
  failed = false,
  detail = null,
  activeSeason = null,
  historyMode = "hajj",
  showAllStaff = false,
  loadId = 0,
  toastTimer;

const saved = new Set(stored("atlas.saved", []));
let mode = stored("atlas.layout", "grid"),
  section = "directory";

const dirView = $("directory-view"),
  storeEl = $("store"),
  editor = $("editor"),
  sources = $("sources"),
  pageSize = 12;

hydrate();

async function api(path, method = "GET", body) {
  const opts = { method };
  if (body) {
    opts.headers = { "Content-Type": "application/json" };
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(path, opts);
  if (!r.ok) {
    let msg = "Could not connect. Please try again.";
    try {
      msg = (await r.json()).error || msg;
    } catch {}
    throw new Error(msg);
  }
  return r.json();
}

function notify(msg) {
  $("toast").textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").textContent = ""), 2300);
}

function errorBox(msg) {
  return (
    '<div class="empty"><h3>Unable to load this page</h3><p>' +
    e(msg) +
    '</p><button class="secondary" data-retry>Try again</button></div>'
  );
}

async function load() {
  failed = false;
  try {
    const data = await api("/api/directory");
    agencies = data.agencies;
    meta = data.source;
    loaded = true;
    const districts = [
      ...new Set(agencies.map((a) => a.city).filter(Boolean)),
    ].sort();
    $("district").innerHTML =
      '<option value="">All districts</option>' +
      districts.map((d) => "<option>" + e(d) + "</option>").join("");
    $("agency-total").textContent = agencies.length.toLocaleString();
    $("district-total").textContent = districts.length;
    $("attribution").innerHTML =
      "<p>" +
      e(meta.coverage) +
      "</p><p><b>" +
      agencies.length +
      " agencies across " +
      districts.length +
      " districts.</b><br>Imported " +
      e(
        new Date(meta.imported_at).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "long",
          year: "numeric",
          timeZone: "Asia/Dhaka",
        }),
      ) +
      '. Licence numbers identify each agency across imports.</p><p>Agency profiles, packages, historical pilgrim counts, and gender/age statistics come from the official directory. Community reviews are visitor-submitted.</p>' +
      (isHttp(meta.source)
        ? '<a class="source-link" href="' +
          e(meta.source) +
          '" target="_blank" rel="noopener">Bangladesh Haj Management Portal ' +
          icon("link") +
          "</a>"
        : "");
    const queryParam = new URLSearchParams(location.search).get("agency");
    if (queryParam && !location.hash.startsWith("#agency/")) {
      history.replaceState(
        null,
        "",
        location.pathname + "#agency/" + encodeURIComponent(queryParam),
      );
    }
    render();
    await route();
  } catch (err) {
    failed = true;
    $("result-count").textContent = "Directory unavailable";
    $("cards").innerHTML = errorBox(err.message);
  }
  $("cards").setAttribute("aria-busy", "false");
}

function reviewLabel(a) {
  return a.reviews
    ? e(Number(a.rating).toFixed(1)) +
        " · " +
        a.reviews +
        " review" +
        (a.reviews === 1 ? "" : "s")
    : "No reviews yet";
}

function card(a) {
  const idx = a.imageIndex,
    s = saved.has(a.licence),
    link = "#agency/" + encodeURIComponent(a.licence);
  const pills = [];
  if (a.min_price != null) {
    pills.push(
      '<span class="card-pill price">From ' +
        e(formatMoney(a.min_price)) +
        (a.package_count ? " · " + a.package_count + " pkg" + (a.package_count === 1 ? "" : "s") : "") +
        "</span>",
    );
  }
  if (a.past_pilgrims > 0) {
    pills.push(
      '<span class="card-pill">' +
        e(formatNumber(a.past_pilgrims)) +
        " past pilgrims</span>",
    );
  } else if (a.male_pilgrims + a.female_pilgrims > 0) {
    pills.push(
      '<span class="card-pill">' +
        e(formatNumber(a.male_pilgrims + a.female_pilgrims)) +
        " pilgrims (2027)</span>",
    );
  }
  return (
    '<article class="agency-card"><div class="card-art"><img alt="" src="./images/architecture-' +
    idx +
    '.webp" loading="lazy"><span class="licence">' +
    icon("badge") +
    "HL-" +
    e(a.licence) +
    '</span><button class="bookmark-btn" data-save="' +
    e(a.licence) +
    '" aria-label="' +
    (s ? "Unsave " : "Save ") +
    e(a.name) +
    '" aria-pressed="' +
    s +
    '">' +
    icon("bookmark") +
    '</button></div><div class="card-body"><h3><a href="' +
    link +
    '">' +
    e(a.name) +
    '</a></h3><span class="place">' +
    icon("pin") +
    e(a.city || "District unlisted") +
    "</span>" +
    (pills.length ? '<div class="card-specs">' + pills.join("") + "</div>" : "") +
    '<div class="card-foot"><span class="review-count">' +
    icon("star") +
    reviewLabel(a) +
    '</span><a class="profile-link" href="' +
    link +
    '">Visit store ' +
    icon("next") +
    "</a></div></div></article>"
  );
}

function render() {
  const isSaved = section === "saved";
  $("section-kicker").textContent = isSaved
    ? "Your shortlist"
    : "Agency directory";
  $("directory-title").textContent = isSaved
    ? "Saved agencies"
    : "Explore agencies";
  for (const s of ["directory", "saved"]) {
    const a = $("nav-" + s);
    a.classList.toggle("active", s === section && !location.hash.startsWith("#agency/"));
    if (s === section && !location.hash.startsWith("#agency/")) {
      a.setAttribute("aria-current", "page");
    } else {
      a.removeAttribute("aria-current");
    }
  }
  $("saved-count").textContent = saved.size;
  $("saved-count").hidden = !saved.size;
  $("cards").classList.toggle("list", mode === "list");
  for (const v of ["list", "grid"])
    $(v + "-view").setAttribute("aria-pressed", String(mode === v));
  if (!loaded || failed) return;
  const term = $("query").value.trim().toLowerCase(),
    district = $("district").value,
    sortVal = $("sort").value;
  const rows = agencies
    .map((a, i) => ({ ...a, imageIndex: (i % 4) + 1 }))
    .filter(
      (a) =>
        (!isSaved || saved.has(a.licence)) &&
        (!district || a.city === district) &&
        (!term ||
          a.name.toLowerCase().includes(term) ||
          ("hl-" + a.licence).includes(term.replace(/^hl\s*[-–]?\s*/, "hl-"))),
    );
  if (sortVal === "name")
    rows.sort((a, b) => a.name.localeCompare(b.name, "en"));
  else if (sortVal === "price-asc")
    rows.sort(
      (a, b) =>
        (a.min_price ?? 1e12) - (b.min_price ?? 1e12) ||
        a.licence.localeCompare(b.licence),
    );
  else if (sortVal === "price-desc")
    rows.sort(
      (a, b) =>
        (b.min_price ?? -1) - (a.min_price ?? -1) ||
        a.licence.localeCompare(b.licence),
    );
  else if (sortVal === "experience")
    rows.sort(
      (a, b) =>
        (b.past_pilgrims || 0) - (a.past_pilgrims || 0) ||
        a.licence.localeCompare(b.licence),
    );
  else if (sortVal === "rating")
    rows.sort(
      (a, b) => (b.rating || 0) - (a.rating || 0) || b.reviews - a.reviews,
    );
  $("reset").hidden = !term && !district;
  const pages = Math.ceil(rows.length / pageSize);
  page = Math.max(1, Math.min(page, pages));
  const start = (page - 1) * pageSize;
  $("result-count").innerHTML = rows.length
    ? "Showing <b>" +
      (start + 1) +
      "–" +
      Math.min(start + pageSize, rows.length) +
      "</b> of <b>" +
      rows.length +
      "</b> " +
      (isSaved ? "saved " : "") +
      (rows.length === 1 ? "agency" : "agencies")
    : "0 agencies";
  $("cards").innerHTML = rows.length
    ? rows
        .slice(start, start + pageSize)
        .map(card)
        .join("")
    : '<div class="empty">' +
      icon(isSaved && !saved.size ? "bookmark" : "search") +
      "<h3>" +
      (isSaved && !saved.size
        ? "Your shortlist is empty"
        : "No matching agencies") +
      "</h3><p>" +
      (isSaved && !saved.size
        ? "Save an agency using the bookmark on its card."
        : "Try another name, licence number or district.") +
      "</p>" +
      (isSaved && !saved.size
        ? '<a class="secondary" href="#directory">Browse directory</a>'
        : '<button class="secondary" data-clear>Clear filters</button>') +
      "</div>";
  function pageBtn(n, label, body, disabled = false) {
    return (
      '<button type="button" class="page-btn" aria-label="' +
      label +
      '" data-page="' +
      n +
      '" ' +
      (disabled ? "disabled" : "") +
      (label === "Page " + page ? ' aria-current="page"' : "") +
      ">" +
      body +
      "</button>"
    );
  }
  let buttons = "";
  if (pages > 1) {
    buttons = pageBtn(page - 1, "Previous page", icon("prev"), page === 1);
    const nums = [
      ...new Set([1, Math.max(1, page - 1), page, page + 1, 2, pages]),
    ]
      .filter((n) => n <= pages)
      .sort((a, b) => a - b);
    nums.forEach((n, i) => {
      if (i && n - nums[i - 1] > 1) buttons += '<span class="dots">…</span>';
      buttons += pageBtn(n, "Page " + n, n);
    });
    buttons += pageBtn(page + 1, "Next page", icon("next"), page === pages);
  }
  $("pagination").innerHTML = buttons;
}

function clearFilters() {
  $("query").value = "";
  $("district").value = "";
  page = 1;
  render();
}

$("query").addEventListener("input", () => {
  page = 1;
  render();
});
for (const id of ["district", "sort"])
  $(id).addEventListener("change", () => {
    page = 1;
    render();
  });
$("reset").onclick = clearFilters;
for (const v of ["list", "grid"])
  $(v + "-view").onclick = () => {
    mode = v;
    remember("atlas.layout", v);
    render();
  };

document.addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  if (b.dataset.save) {
    const id = b.dataset.save;
    if (saved.has(id)) saved.delete(id);
    else saved.add(id);
    remember("atlas.saved", [...saved]);
    render();
    if (!storeEl.hidden && detail?.agency.licence === id) renderStore();
    document
      .querySelector('[data-save="' + CSS.escape(id) + '"]')
      ?.focus({ preventScroll: true });
    notify(saved.has(id) ? "Agency saved" : "Agency removed from saved");
  }
  if (b.dataset.page) {
    page = Number(b.dataset.page);
    render();
    $("directory-title").scrollIntoView({ block: "start" });
  }
  if (b.hasAttribute("data-clear")) clearFilters();
  if (b.hasAttribute("data-retry")) {
    if (!storeEl.hidden) route();
    else load();
  }
  if (b.classList.contains("close")) b.closest("dialog").close();
});

$("source-info").onclick = () => sources.showModal();
for (const d of [editor, sources])
  d.addEventListener("click", (ev) => {
    if (ev.target === d) {
      const r = d.getBoundingClientRect();
      if (
        ev.clientX < r.left ||
        ev.clientX > r.right ||
        ev.clientY < r.top ||
        ev.clientY > r.bottom
      )
        d.close();
    }
  });

function closeButton() {
  return (
    '<button class="icon-btn close" aria-label="Close">' +
    icon("x") +
    "</button>"
  );
}

async function route() {
  const hash = location.hash.slice(1),
    id = ++loadId;
  if (hash.startsWith("agency/")) {
    if (!loaded) return;
    const licence = decodeURIComponent(hash.slice(7));
    dirView.hidden = true;
    storeEl.hidden = false;
    render();
    window.scrollTo(0, 0);
    storeEl.innerHTML =
      '<div class="store-loading"><div class="store-crumb"><a href="#directory">' +
      icon("prev") +
      " All Agencies</a></div><div class=\"empty\"><h3>Loading agency store…</h3><p>Fetching official packages, historical Hajj stats, and reviews for HL-" +
      e(licence) +
      ".</p></div></div>";
    try {
      const result = await api("/api/agencies/" + encodeURIComponent(licence));
      if (id !== loadId || storeEl.hidden) return;
      detail = result;
      activeSeason = null;
      historyMode = "hajj";
      showAllStaff = false;
      document.title = detail.agency.name + " (HL-" + detail.agency.licence + ") · Hajj Atlas";
      renderStore();
    } catch (err) {
      if (id === loadId) {
        storeEl.innerHTML =
          '<div class="store-crumb"><a href="#directory">' +
          icon("prev") +
          " All Agencies</a></div>" +
          errorBox(err.message);
      }
    }
  } else {
    if (editor.open) editor.close();
    storeEl.hidden = true;
    dirView.hidden = false;
    document.title = "Hajj Atlas · Bangladesh Agency Directory";
    const next = hash === "saved" ? "saved" : "directory";
    if (section !== next) {
      section = next;
      clearFilters();
    }
    render();
  }
}

addEventListener("hashchange", route);

function actions(item, kind) {
  return item.mine
    ? '<div class="entry-actions"><button class="link-btn" data-edit="' +
        kind +
        '" data-id="' +
        item.id +
        '">Edit</button><button class="danger" data-delete="' +
        kind +
        '" data-id="' +
        item.id +
        '">Remove</button></div>'
    : "";
}

function renderPackagesSection(packages) {
  if (!packages.length) {
    return (
      '<section id="sec-packages" class="store-sec"><div class="sec-head"><div><span class="sec-eyebrow">Official Packages</span><h2>Hajj 2027 Packages</h2></div></div>' +
      '<div class="store-empty-box">No official package listings have been published for this agency yet.</div></section>'
    );
  }
  const cards = packages
    .map((p, idx) => {
      const tier =
        idx === 0
          ? "Most Affordable"
          : idx === packages.length - 1 && packages.length > 2
            ? "Premium Tier"
            : "Package " + (idx + 1);
      const specs = [
        p.flight_out || p.flight_return
          ? [
              icon("plane"),
              "Flights",
              [p.flight_out, p.flight_return].filter(Boolean).join(" · "),
            ]
          : null,
        p.makkah_stay || p.makkah_distance
          ? [
              icon("bed"),
              "Makkah",
              [p.makkah_stay, p.makkah_distance, p.makkah_meals]
                .filter(Boolean)
                .join(" · "),
            ]
          : null,
        p.makkah_second_stay
          ? [icon("building"), "Makkah Shifting", p.makkah_second_stay]
          : null,
        p.madinah_stay || p.madinah_distance
          ? [
              icon("bed"),
              "Madinah",
              [p.madinah_stay, p.madinah_distance, p.madinah_meals]
                .filter(Boolean)
                .join(" · "),
            ]
          : null,
        p.mina_category || p.mina_zone || p.mina_meals
          ? [
              icon("shield"),
              "Mina Service",
              [p.mina_category, p.mina_zone, p.mina_meals ? "Meals: " + p.mina_meals : ""]
                .filter(Boolean)
                .join(" · "),
            ]
          : null,
      ].filter(Boolean);
      const priceText =
        p.price != null ? formatMoney(p.price) : p.price_display || "Price unlisted";
      return (
        '<article class="pkg-card"><div class="pkg-top"><div class="pkg-badges"><span class="pkg-tier">' +
        e(tier) +
        "</span>" +
        (p.duration
          ? '<span class="pkg-dur">' + icon("calendar") + e(p.duration) + "</span>"
          : "") +
        '</div><div class="pkg-price">' +
        e(priceText) +
        '<span>BDT / pilgrim</span></div><h3 class="pkg-title">' +
        e(p.title) +
        '</h3></div><ul class="pkg-specs">' +
        specs
          .map(
            ([ico, label, val]) =>
              "<li>" +
              ico +
              "<div><strong>" +
              e(label) +
              "</strong><span>" +
              e(val) +
              "</span></div></li>",
          )
          .join("") +
        "</ul></article>"
      );
    })
    .join("");

  const compare =
    packages.length > 1
      ? '<div class="compare-block"><h3>Compare packages side by side</h3><div class="compare-scroll"><table class="compare-table"><thead><tr><th>Feature</th>' +
        packages
          .map(
            (p) =>
              "<th><span>" +
              e(p.title) +
              "</span><b>" +
              e(p.price != null ? formatMoney(p.price) : p.price_display) +
              "</b></th>",
          )
          .join("") +
        "</tr></thead><tbody>" +
        [
          ["Duration", (p) => p.duration || "—"],
          ["Makkah Stay", (p) => p.makkah_stay || "—"],
          ["Makkah Distance", (p) => p.makkah_distance || "—"],
          ["Madinah Stay", (p) => p.madinah_stay || "—"],
          ["Madinah Distance", (p) => p.madinah_distance || "—"],
          ["Mina Category / Zone", (p) => [p.mina_category, p.mina_zone].filter(Boolean).join(" · ") || "—"],
          ["Outbound Flight", (p) => p.flight_out || "—"],
          ["Return Flight", (p) => p.flight_return || "—"],
        ]
          .map(
            ([rowLabel, fn]) =>
              "<tr><th>" +
              e(rowLabel) +
              "</th>" +
              packages.map((p) => "<td>" + e(fn(p)) + "</td>").join("") +
              "</tr>",
          )
          .join("") +
        "</tbody></table></div></div>"
      : "";

  return (
    '<section id="sec-packages" class="store-sec"><div class="sec-head"><div><span class="sec-eyebrow">Official Offerings</span><h2>Hajj 2027 Packages (' +
    packages.length +
    ')</h2></div><span class="sec-note">Published by agency on Ministry portal</span></div><div class="pkg-grid">' +
    cards +
    "</div>" +
    compare +
    "</section>"
  );
}

function renderDemographicsSection(demographics) {
  const seasons = [...new Set(demographics.map((d) => d.season).filter(Boolean))];
  if (!seasons.length) {
    return (
      '<section id="sec-demographics" class="store-sec"><div class="sec-head"><div><span class="sec-eyebrow">Pilgrim Analytics</span><h2>Male, Female & Age Demographics</h2></div></div>' +
      '<div class="store-empty-box">No demographic breakdown has been recorded for this agency yet.</div></section>'
    );
  }
  if (!activeSeason || !seasons.includes(activeSeason)) activeSeason = seasons[0];
  const rows = demographics.filter((d) => d.season === activeSeason);
  const byCat = (cat) => rows.filter((r) => r.category === cat);
  const genders = byCat("gender");
  const ages = byCat("age");
  const divisions = byCat("division");
  const professions = byCat("profession");

  const male = genders.find((g) => g.label === "Male")?.pilgrims || 0;
  const female = genders.find((g) => g.label === "Female")?.pilgrims || 0;
  const totalGen = male + female;
  const malePct = totalGen ? Math.round((male / totalGen) * 100) : 0;
  const femalePct = totalGen ? 100 - malePct : 0;
  const circ = 2 * Math.PI * 44;
  const maleArc = totalGen ? (male / totalGen) * circ : 0;

  const genderHtml = totalGen
    ? '<div class="stat-card"><h3>Male & Female Pilgrims</h3><div class="gender-visual"><svg class="donut" viewBox="0 0 110 110" aria-hidden="true"><circle cx="55" cy="55" r="44" fill="none" stroke="#c86b51" stroke-width="14"/><circle cx="55" cy="55" r="44" fill="none" stroke="#185449" stroke-width="14" stroke-dasharray="' +
      maleArc.toFixed(1) +
      " " +
      circ.toFixed(1) +
      '" transform="rotate(-90 55 55)"/><text x="55" y="52" text-anchor="middle" class="donut-num">' +
      e(formatNumber(totalGen)) +
      '</text><text x="55" y="67" text-anchor="middle" class="donut-lbl">Pilgrims</text></svg><div class="gender-legend"><div class="g-row"><span class="dot male"></span><div><b>Male</b><span>' +
      e(formatNumber(male)) +
      " pilgrims (" +
      malePct +
      '%)</span></div></div><div class="g-row"><span class="dot female"></span><div><b>Female</b><span>' +
      e(formatNumber(female)) +
      " pilgrims (" +
      femalePct +
      '%)</span></div></div><div class="split-bar"><span class="split-m" style="width:' +
      malePct +
      '%"></span><span class="split-f" style="width:' +
      femalePct +
      '%"></span></div></div></div></div>'
    : '<div class="stat-card"><h3>Male & Female Pilgrims</h3><p class="service-empty">No gender breakdown recorded for ' +
      e(activeSeason) +
      ".</p></div>";

  const ageMax = Math.max(1, ...ages.map((a) => a.pilgrims));
  const ageHtml = ages.length
    ? '<div class="stat-card"><h3>Age-Specific Breakdown</h3><div class="bar-list">' +
      ages
        .map(
          (a) =>
            '<div class="bar-item"><div class="bar-meta"><span>' +
            e(a.label) +
            "</span><b>" +
            e(formatNumber(a.pilgrims)) +
            (a.percentage != null ? " (" + e(a.percentage) + "%)" : "") +
            '</b></div><div class="bar-track"><span class="bar-fill age" style="width:' +
            Math.max(4, Math.round((a.pilgrims / ageMax) * 100)) +
            '%"></span></div></div>',
        )
        .join("") +
      "</div></div>"
    : '<div class="stat-card"><h3>Age-Specific Breakdown</h3><p class="service-empty">No age data recorded for ' +
      e(activeSeason) +
      ".</p></div>";

  const divMax = Math.max(1, ...divisions.map((d) => d.pilgrims));
  const divHtml = divisions.length
    ? '<div class="stat-card"><h3>Pilgrims by Division</h3><div class="bar-list">' +
      divisions
        .map(
          (d) =>
            '<div class="bar-item"><div class="bar-meta"><span>' +
            e(d.label) +
            "</span><b>" +
            e(formatNumber(d.pilgrims)) +
            (d.percentage != null ? " (" + e(d.percentage) + "%)" : "") +
            '</b></div><div class="bar-track"><span class="bar-fill div" style="width:' +
            Math.max(4, Math.round((d.pilgrims / divMax) * 100)) +
            '%"></span></div></div>',
        )
        .join("") +
      "</div></div>"
    : "";

  const profMax = Math.max(1, ...professions.map((p) => p.pilgrims));
  const profHtml = professions.length
    ? '<div class="stat-card"><h3>Pilgrims by Profession</h3><div class="bar-list">' +
      professions
        .slice(0, 8)
        .map(
          (p) =>
            '<div class="bar-item"><div class="bar-meta"><span>' +
            e(p.label) +
            "</span><b>" +
            e(formatNumber(p.pilgrims)) +
            (p.percentage != null ? " (" + e(p.percentage) + "%)" : "") +
            '</b></div><div class="bar-track"><span class="bar-fill prof" style="width:' +
            Math.max(4, Math.round((p.pilgrims / profMax) * 100)) +
            '%"></span></div></div>',
        )
        .join("") +
      "</div></div>"
    : "";

  const seasonTabs =
    seasons.length > 1
      ? '<div class="season-pills" role="tablist" aria-label="Season statistics">' +
        seasons
          .map(
            (s) =>
              '<button type="button" class="pill-btn' +
              (s === activeSeason ? " active" : "") +
              '" data-season="' +
              e(s) +
              '">' +
              e(s) +
              "</button>",
          )
          .join("") +
        "</div>"
      : '<span class="sec-note">' + e(activeSeason) + "</span>";

  return (
    '<section id="sec-demographics" class="store-sec"><div class="sec-head"><div><span class="sec-eyebrow">Pilgrim Analytics</span><h2>Male, Female & Age Demographics</h2></div>' +
    seasonTabs +
    '</div><div class="stats-grid">' +
    genderHtml +
    ageHtml +
    divHtml +
    profHtml +
    "</div></section>"
  );
}

function renderHistorySection(yearlyStats, profile) {
  const hajj = yearlyStats.filter((x) => x.stat_type === "hajj");
  const prereg = yearlyStats.filter((x) => x.stat_type === "prereg");
  const activeList = historyMode === "prereg" && prereg.length ? prereg : hajj;
  const lead = parseJson(profile?.lead_summary, null);

  let chartBlock = "";
  if (!hajj.length && !prereg.length) {
    chartBlock =
      '<div class="store-empty-box">No previous Hajj or pre-registration yearly statistics were found for this agency.</div>';
  } else {
    const maxVal = Math.max(1, ...activeList.map((y) => y.pilgrims));
    const total = activeList.reduce((s, y) => s + y.pilgrims, 0);
    const peak = activeList.reduce(
      (best, y) => (y.pilgrims > best.pilgrims ? y : best),
      activeList[0],
    );
    chartBlock =
      '<div class="history-card"><div class="history-summary"><div><span>Total (' +
      activeList.length +
      " years)</span><b>" +
      e(formatNumber(total)) +
      " pilgrims</b></div><div><span>Peak year</span><b>" +
      e(peak.year_num || peak.year_label) +
      " (" +
      e(formatNumber(peak.pilgrims)) +
      ')</b></div></div><div class="col-chart">' +
      activeList
        .map((y) => {
          const pct = Math.max(6, Math.round((y.pilgrims / maxVal) * 100));
          const lbl = y.year_num ? String(y.year_num) : y.year_label;
          return (
            '<div class="col-bar"><span class="col-val">' +
            e(formatNumber(y.pilgrims)) +
            '</span><div class="col-track"><span class="col-fill' +
            (historyMode === "prereg" ? " prereg" : "") +
            '" style="height:' +
            pct +
            '%"></span></div><span class="col-yr">' +
            e(lbl) +
            "</span></div>"
          );
        })
        .join("") +
      "</div></div>";
  }

  const leadBlock = lead
    ? '<div class="lead-banner"><div><strong>Lead Agency Coordination (2027)</strong><span>Coordinates packages & logistics across partner agencies</span></div><div class="lead-nums"><div><span>Own Registered</span><b>' +
      e(formatNumber(lead.own_registered)) +
      "</b></div><div><span>Partner Agencies</span><b>" +
      e(formatNumber(lead.coordinating_pilgrims)) +
      "</b></div><div><span>Total Coordinated</span><b>" +
      e(formatNumber(lead.total_pilgrims)) +
      "</b></div></div></div>"
    : "";

  const toggles =
    hajj.length && prereg.length
      ? '<div class="season-pills"><button type="button" class="pill-btn' +
        (historyMode === "hajj" ? " active" : "") +
        '" data-history="hajj">Past Hajj Sent</button><button type="button" class="pill-btn' +
        (historyMode === "prereg" ? " active" : "") +
        '" data-history="prereg">Pre-Registered</button></div>'
      : "";

  return (
    '<section id="sec-history" class="store-sec"><div class="sec-head"><div><span class="sec-eyebrow">Track Record</span><h2>Previous Hajj & Registration History</h2></div>' +
    toggles +
    "</div>" +
    chartBlock +
    leadBlock +
    "</section>"
  );
}

function renderArrangementsSection(hotels, transport) {
  const renderList = (kind, items, heading, addLabel, emptyMsg) =>
    '<div class="arr-col"><div class="section-head"><h3>' +
    heading +
    '</h3><button class="secondary" data-edit="' +
    kind +
    '">' +
    icon("plus") +
    addLabel +
    "</button></div>" +
    (items.length
      ? items
          .map(
            (x) =>
              '<article class="entry"><strong>' +
              e(x.name) +
              '</strong><span class="meta">' +
              e(kind === "hotels" ? x.city : x.route) +
              "</span>" +
              (x.notes ? "<p>" + e(x.notes) + "</p>" : "") +
              (isHttp(x.source)
                ? '<a class="source-link" href="' +
                  e(x.source) +
                  '" target="_blank" rel="noopener">Package source ' +
                  icon("link") +
                  "</a>"
                : '<span class="meta">Community contribution</span>') +
              actions(x, kind) +
              "</article>",
          )
          .join("")
      : '<p class="service-empty">' + emptyMsg + "</p>") +
    "</div>";

  return (
    '<section id="sec-arrangements" class="store-sec"><div class="sec-head"><div><span class="sec-eyebrow">Travel & Lodging</span><h2>Hotels & Transport Arrangements</h2></div></div><div class="arr-grid">' +
    renderList(
      "hotels",
      hotels,
      "Hotels",
      "Add hotel",
      "No specific hotel entries recorded yet.",
    ) +
    renderList(
      "transport",
      transport,
      "Transport",
      "Add transport",
      "No transport entries recorded yet.",
    ) +
    "</div></section>"
  );
}

function renderOrganizationSection(profile) {
  const owners = parseJson(profile?.owners, []) || [];
  const staff = parseJson(profile?.staff, []) || [];
  const bank = parseJson(profile?.bank_info, null);

  if (!owners.length && !staff.length && !bank) return "";

  const ownersHtml = owners.length
    ? '<div class="org-block"><h3>Ownership & Directors (' +
      owners.length +
      ')</h3><div class="people-grid">' +
      owners
        .map(
          (p) =>
            '<div class="person-card"><strong>' +
            e(p.name) +
            "</strong><span>" +
            e(p.role || "Director") +
            "</span></div>",
        )
        .join("") +
      "</div></div>"
    : "";

  const visibleStaff = showAllStaff ? staff : staff.slice(0, 6);
  const staffHtml = staff.length
    ? '<div class="org-block"><div class="section-head"><h3>Staff & Saudi Representatives (' +
      staff.length +
      ")</h3>" +
      (staff.length > 6
        ? '<button type="button" class="link-btn" data-toggle-staff>' +
          (showAllStaff ? "Show fewer" : "Show all " + staff.length) +
          "</button>"
        : "") +
      '</div><div class="people-grid">' +
      visibleStaff
        .map(
          (p) =>
            '<div class="person-card"><strong>' +
            e(p.name) +
            "</strong><span>" +
            e(p.role || "Staff") +
            "</span></div>",
        )
        .join("") +
      "</div></div>"
    : "";

  const bankHtml = bank
    ? '<div class="org-block"><h3>' +
      icon("bank") +
      ' Verified Hajj Bank Account</h3><dl class="bank-grid">' +
      [
        ["Bank Name", bank.bank_name],
        ["Account Name", bank.account_name],
        ["Account Number", bank.account_number],
        ["Branch / Routing", bank.branch],
        ["IBAN", bank.iban],
      ]
        .filter(([, v]) => v)
        .map(([k, v]) => "<div><dt>" + e(k) + "</dt><dd>" + e(v) + "</dd></div>")
        .join("") +
      "</dl></div>"
    : "";

  return (
    '<section id="sec-org" class="store-sec"><div class="sec-head"><div><span class="sec-eyebrow">Verified Credentials</span><h2>Organization, Team & Bank Account</h2></div></div>' +
    ownersHtml +
    staffHtml +
    bankHtml +
    "</section>"
  );
}

function renderReviewsSection(reviews) {
  const mine = reviews.find((r) => r.mine);
  const avg = reviews.length
    ? (reviews.reduce((s, r) => s + r.overall, 0) / reviews.length).toFixed(1)
    : "0.0";
  const counts = [5, 4, 3, 2, 1].map((star) => ({
    star,
    count: reviews.filter((r) => r.overall === star).length,
  }));

  return (
    '<section id="sec-reviews" class="store-sec"><div class="sec-head"><div><span class="sec-eyebrow">Community Feedback</span><h2>Pilgrim Reviews (' +
    reviews.length +
    ')</h2></div><button class="primary" data-edit="reviews" ' +
    (mine ? 'data-id="' + mine.id + '"' : "") +
    ">" +
    icon(mine ? "star" : "plus") +
    (mine ? "Edit my review" : "Write a review") +
    '</button></div><div class="reviews-layout"><div class="rating-panel"><div class="rating-big"><b>' +
    (reviews.length ? e(avg) : "—") +
    '</b><span>' +
    (reviews.length ? "out of 5 · " + reviews.length + " review" + (reviews.length === 1 ? "" : "s") : "No ratings yet") +
    '</span></div><div class="rating-bars">' +
    counts
      .map((c) => {
        const pct = reviews.length ? Math.round((c.count / reviews.length) * 100) : 0;
        return (
          '<div class="r-bar-row"><span>' +
          c.star +
          ' ★</span><div class="bar-track"><span class="bar-fill star" style="width:' +
          pct +
          '%"></span></div><b>' +
          pct +
          "%</b></div>"
        );
      })
      .join("") +
    '</div></div><div class="reviews-feed">' +
    (reviews.length
      ? reviews
          .map(
            (r) =>
              '<article class="entry"><div class="author-line"><strong>' +
              e(r.display_name) +
              '</strong><span class="rating-score">★ ' +
              r.overall +
              ' / 5</span></div><span class="meta">' +
              e(r.updated_at.slice(0, 10)) +
              (r.hotel ? " · Hotel " + r.hotel + "/5" : "") +
              (r.transport ? " · Transport " + r.transport + "/5" : "") +
              "</span><p>" +
              e(r.comment) +
              "</p>" +
              actions(r, "reviews") +
              "</article>",
          )
          .join("")
      : '<div class="store-empty-box">No reviews yet. Share your Hajj experience with this agency.</div>') +
    "</div></div></section>"
  );
}

function renderStore() {
  const {
    agency: a,
    profile: p,
    packages = [],
    yearly_stats = [],
    demographics = [],
    hotels = [],
    transport = [],
    reviews = [],
  } = detail;
  const isSaved = saved.has(a.licence);
  const prices = packages.map((x) => x.price).filter((x) => x != null);
  const minPrice = prices.length ? Math.min(...prices) : p?.min_package_price;
  const maxPrice = prices.length ? Math.max(...prices) : null;
  const priceRange =
    minPrice != null
      ? maxPrice && maxPrice > minPrice
        ? formatMoney(minPrice) + " – " + formatMoney(maxPrice)
        : "From " + formatMoney(minPrice)
      : "Not published";

  const male = p?.male_pilgrims || 0;
  const female = p?.female_pilgrims || 0;
  const total2027 = male + female;
  const malePct = total2027 ? Math.round((male / total2027) * 100) : 0;
  const femalePct = total2027 ? 100 - malePct : 0;
  const avg = reviews.length
    ? (reviews.reduce((s, r) => s + r.overall, 0) / reviews.length).toFixed(1)
    : null;
  const mine = reviews.find((r) => r.mine);

  storeEl.innerHTML =
    '<nav class="store-crumb" aria-label="Breadcrumb"><a href="#directory">' +
    icon("prev") +
    " All Agencies</a>" +
    (a.city
      ? '<span>/</span><button type="button" class="crumb-btn" data-filter-district="' +
        e(a.city) +
        '">' +
        e(a.city) +
        "</button>"
      : "") +
    "<span>/</span><b>HL-" +
    e(a.licence) +
    "</b></nav>" +
    '<header class="store-hero"><div class="store-hero-main"><div class="store-badges"><span class="verified-badge">' +
    icon("shield") +
    "Verified Ministry Portal · HL-" +
    e(a.licence) +
    "</span>" +
    (a.status ? '<span class="status-pill">' + e(a.status) + "</span>" : "") +
    "</div><h1>" +
    e(a.name) +
    '</h1><div class="store-submeta"><span>' +
    icon("pin") +
    e(a.city || "District unlisted") +
    (a.address ? " · " + e(a.address) : "") +
    "</span><span>" +
    icon("star") +
    (avg
      ? e(avg) + " / 5 (" + reviews.length + " review" + (reviews.length === 1 ? "" : "s") + ")"
      : "No reviews yet") +
    '</span></div></div><div class="store-hero-actions"><button type="button" class="secondary" data-save="' +
    e(a.licence) +
    '" aria-pressed="' +
    isSaved +
    '">' +
    icon("bookmark") +
    (isSaved ? "Saved" : "Save Store") +
    '</button><button type="button" class="secondary" data-share-store>' +
    icon("share") +
    "Share Link</button>" +
    (isHttp(a.source)
      ? '<a class="primary store-ext" href="' +
        e(a.source) +
        '" target="_blank" rel="noopener">Official Portal ' +
        icon("link") +
        "</a>"
      : "") +
    "</div></header>" +
    '<nav class="store-nav" aria-label="Store sections">' +
    [
      ["sec-packages", "Packages (" + packages.length + ")"],
      ["sec-demographics", "Gender & Age Stats"],
      ["sec-history", "Past Hajj History"],
      ["sec-arrangements", "Hotels & Transport"],
      ["sec-org", "Leadership & Bank"],
      ["sec-reviews", "Reviews (" + reviews.length + ")"],
    ]
      .map(
        ([target, label]) =>
          '<button type="button" class="store-jump" data-jump="' +
          target +
          '">' +
          e(label) +
          "</button>",
      )
      .join("") +
    '</nav><div class="store-kpis"><div class="kpi-card"><span>Starting Package</span><b>' +
    e(minPrice != null ? formatMoney(minPrice) : "Not listed") +
    "</b><small>" +
    packages.length +
    " Hajj 2027 package" +
    (packages.length === 1 ? "" : "s") +
    '</small></div><div class="kpi-card"><span>2027 Pilgrims (M / F)</span><b>' +
    e(total2027 ? formatNumber(total2027) : "0") +
    "</b><small>" +
    (total2027
      ? e(formatNumber(male)) + " Male (" + malePct + "%) · " + e(formatNumber(female)) + " Female (" + femalePct + "%)"
      : "No 2027 breakdown yet") +
    '</small></div><div class="kpi-card"><span>Past Hajj Track Record</span><b>' +
    e(formatNumber(p?.total_historical_pilgrims || 0)) +
    "</b><small>Across " +
    (p?.past_years_count || 0) +
    " previous Hajj season" +
    ((p?.past_years_count || 0) === 1 ? "" : "s") +
    '</small></div><div class="kpi-card"><span>Management & Team</span><b>' +
    ((parseJson(p?.owners, []) || []).length + (p?.staff_count || 0)) +
    "</b><small>" +
    (parseJson(p?.owners, []) || []).length +
    " Directors · " +
    (p?.staff_count || 0) +
    ' Staff</small></div></div><div class="store-layout"><div class="store-main">' +
    renderPackagesSection(packages) +
    renderDemographicsSection(demographics) +
    renderHistorySection(yearly_stats, p) +
    renderArrangementsSection(hotels, transport) +
    renderOrganizationSection(p) +
    renderReviewsSection(reviews) +
    '</div><aside class="store-aside"><div class="buy-box"><span class="buy-eyebrow">Agency Store Box</span><div class="buy-price">' +
    e(priceRange) +
    '</div><dl class="buy-facts"><div><dt>Licence</dt><dd>HL-' +
    e(a.licence) +
    "</dd></div><div><dt>Status</dt><dd>" +
    e(a.status || "—") +
    "</dd></div><div><dt>District</dt><dd>" +
    e(a.city || "—") +
    "</dd></div>" +
    (a.address ? "<div><dt>Office</dt><dd>" + e(a.address) + "</dd></div>" : "") +
    (a.phone
      ? '<div><dt>Phone</dt><dd><a href="tel:' +
        e(a.phone.replace(/[^\d+]/g, "")) +
        '">' +
        e(a.phone) +
        "</a></dd></div>"
      : "") +
    (a.email
      ? '<div><dt>Email</dt><dd><a href="mailto:' +
        e(encodeURIComponent(a.email)) +
        '">' +
        e(a.email) +
        "</a></dd></div>"
      : "") +
    '</dl><div class="buy-actions"><button type="button" class="primary" data-edit="reviews" ' +
    (mine ? 'data-id="' + mine.id + '"' : "") +
    ">" +
    icon("star") +
    (mine ? "Edit My Review" : "Write a Review") +
    '</button><button type="button" class="secondary" data-save="' +
    e(a.licence) +
    '">' +
    icon("bookmark") +
    (isSaved ? "Saved in Shortlist" : "Save to Shortlist") +
    "</button>" +
    (isHttp(a.source)
      ? '<a class="source-link" href="' +
        e(a.source) +
        '" target="_blank" rel="noopener">Official Ministry Profile ' +
        icon("link") +
        "</a>"
      : "") +
    "</div></div></aside></div>";
}

storeEl.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  if (b.dataset.jump) {
    $(b.dataset.jump)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  if (b.dataset.season) {
    activeSeason = b.dataset.season;
    renderStore();
    $("sec-demographics")?.scrollIntoView({ block: "nearest" });
  }
  if (b.dataset.history) {
    historyMode = b.dataset.history;
    renderStore();
    $("sec-history")?.scrollIntoView({ block: "nearest" });
  }
  if (b.hasAttribute("data-toggle-staff")) {
    showAllStaff = !showAllStaff;
    renderStore();
    $("sec-org")?.scrollIntoView({ block: "nearest" });
  }
  if (b.dataset.filterDistrict) {
    const d = b.dataset.filterDistrict;
    location.hash = "#directory";
    $("query").value = "";
    $("district").value = d;
    page = 1;
    render();
  }
  if (b.hasAttribute("data-share-store")) {
    try {
      await navigator.clipboard.writeText(location.href);
      notify("Store link copied");
    } catch {
      notify("Copy the URL from your address bar");
    }
  }
  if (b.dataset.edit) openEditor(b.dataset.edit, Number(b.dataset.id) || null);
  if (b.dataset.delete)
    openEditor(b.dataset.delete, Number(b.dataset.id), true);
});

function input(label, name, value, max) {
  return (
    "<label>" +
    e(label) +
    '<input name="' +
    name +
    '" required maxlength="' +
    max +
    '" value="' +
    e(value) +
    '"></label>'
  );
}

function ratingSelect(label, name, value, optional) {
  return (
    "<label>" +
    label +
    '<select aria-label="' +
    e(label) +
    '" name="' +
    name +
    '" ' +
    (optional ? "" : "required") +
    '><option value="">' +
    (optional ? "Unrated" : "Choose…") +
    "</option>" +
    [1, 2, 3, 4, 5]
      .map(
        (n) =>
          "<option " +
          (n === value ? "selected" : "") +
          ' value="' +
          n +
          '">' +
          n +
          " / 5</option>",
      )
      .join("") +
    "</select></label>"
  );
}

function openEditor(kind, id, remove = false) {
  const item = detail[kind].find((x) => x.id === id) || {},
    review = kind === "reviews",
    hotel = kind === "hotels",
    noun = review ? "review" : hotel ? "hotel" : "transport";
  const title =
    (remove ? "Remove " : id ? "Edit " : review ? "Write a " : "Add ") + noun;
  let fields = "";
  if (remove)
    fields =
      "<p>Remove this " + noun + " from " + e(detail.agency.name) + "?</p>";
  else if (review)
    fields =
      input("Display name", "display_name", item.display_name, 60) +
      '<div class="rating-row">' +
      ratingSelect("Overall", "overall", item.overall, false) +
      ratingSelect("Hotel", "hotel", item.hotel, true) +
      ratingSelect("Transport", "transport", item.transport, true) +
      '</div><label>Your experience<textarea name="comment" required rows="4" maxlength="1400">' +
      e(item.comment) +
      "</textarea></label>";
  else
    fields =
      input(
        hotel ? "Hotel name" : "Operator or service",
        "name",
        item.name,
        140,
      ) +
      input(
        hotel ? "City" : "Route",
        hotel ? "city" : "route",
        hotel ? item.city : item.route,
        180,
      ) +
      '<label>Details (optional)<textarea name="notes" maxlength="600" rows="3">' +
      e(item.notes) +
      "</textarea></label>";
  $("editor-body").innerHTML =
    '<div class="modal-pad"><div class="modal-head"><h2 id="edit-title">' +
    title +
    "</h2>" +
    closeButton() +
    '</div><form class="form">' +
    fields +
    '<p class="form-error" role="alert"></p><div class="form-actions"><button type="button" class="secondary close">Cancel</button><button type="submit" class="primary">' +
    (remove ? "Remove" : review ? "Save review" : "Save arrangement") +
    "</button></div></form></div>";
  editor.showModal();
  $("editor-body").querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    const form = ev.target,
      submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    const licence = detail.agency.licence,
      base = "/api/agencies/" + licence;
    const body = Object.fromEntries(new FormData(form));
    if (review)
      for (const key of ["overall", "hotel", "transport"])
        body[key] = body[key] ? Number(body[key]) : null;
    try {
      await api(
        base + "/" + kind + (id ? "/" + id : ""),
        remove ? "DELETE" : id ? "PUT" : "POST",
        remove ? undefined : body,
      );
    } catch (err) {
      form.querySelector(".form-error").textContent = err.message;
      submit.disabled = false;
      return;
    }
    editor.close();
    try {
      detail = await api(base);
      renderStore();
      const a = agencies.find((x) => x.licence === licence);
      if (a) {
        a.reviews = detail.reviews.length;
        a.rating = a.reviews
          ? detail.reviews.reduce((s, r) => s + r.overall, 0) / a.reviews
          : null;
      }
      render();
    } catch (err) {
      storeEl.innerHTML = errorBox(err.message);
    }
  };
}

render();
load();
