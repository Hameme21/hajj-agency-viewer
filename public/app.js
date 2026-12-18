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
  tab = "overview",
  loadId = 0,
  toastTimer;
const saved = new Set(stored("atlas.saved", []));
let mode = stored("atlas.layout", "grid"),
  section = "directory";
const profile = $("profile"),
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
      '. Licence numbers identify each agency across imports.</p><p>Agency profiles link to the government directory. Hotel and transport entries include their source when available. Pilgrims provide their own ratings.</p>' +
      (isHttp(meta.source)
        ? '<a class="source-link" href="' +
          e(meta.source) +
          '" target="_blank" rel="noopener">Bangladesh Haj Management Portal ' +
          icon("link") +
          "</a>"
        : "");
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
  return (
    '<article class="agency-card"><div class="card-art"><img alt="" src="/images/architecture-' +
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
    '</span><div class="card-foot"><span class="review-count">' +
    icon("star") +
    reviewLabel(a) +
    '</span><a class="profile-link" href="' +
    link +
    '">View profile ' +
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
    a.classList.toggle("active", s === section);
    if (s === section) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  $("saved-count").textContent = saved.size;
  $("saved-count").hidden = !saved.size;
  $("cards").classList.toggle("list", mode === "list");
  for (const v of ["list", "grid"])
    $(v + "-view").setAttribute("aria-pressed", String(mode === v));
  if (!loaded || failed) return;
  const term = $("query").value.trim().toLowerCase(),
    district = $("district").value;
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
  if ($("sort").value === "name")
    rows.sort((a, b) => a.name.localeCompare(b.name, "en"));
  if ($("sort").value === "rating")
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
    if (profile.open) route();
    else load();
  }
  if (b.classList.contains("close")) b.closest("dialog").close();
});
$("source-info").onclick = () => sources.showModal();
for (const d of [profile, editor, sources])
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
profile.addEventListener("close", () => {
  if (location.hash.startsWith("#agency/"))
    history.replaceState(null, "", "#" + section);
  document
    .querySelector(
      'a[href="#agency/' + CSS.escape(detail?.agency.licence || "") + '"]',
    )
    ?.focus({ preventScroll: true });
});
async function route() {
  const hash = location.hash.slice(1),
    id = ++loadId;
  if (hash.startsWith("agency/")) {
    if (!loaded) return;
    const licence = hash.slice(7);
    if (!profile.open) profile.showModal();
    $("profile-body").innerHTML =
      '<div class="modal-pad"><div class="modal-head"><h2 id="profile-title">Agency profile</h2>' +
      closeButton() +
      "</div>Loading profile…</div>";
    try {
      const result = await api("/api/agencies/" + encodeURIComponent(licence));
      if (id !== loadId || !profile.open) return;
      detail = result;
      tab = "overview";
      renderProfile();
    } catch (err) {
      if (id === loadId)
        $("profile-body").innerHTML =
          '<div class="modal-pad"><div class="modal-head"><h2 id="profile-title">Agency profile</h2>' +
          closeButton() +
          "</div>" +
          errorBox(err.message) +
          "</div>";
    }
  } else {
    if (editor.open) editor.close();
    if (profile.open) profile.close();
    const next = hash === "saved" ? "saved" : "directory";
    if (section !== next) {
      section = next;
      clearFilters();
    }
    render();
  }
}
addEventListener("hashchange", route);
function field(label, value) {
  return value ? "<dt>" + e(label) + "</dt><dd>" + value + "</dd>" : "";
}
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
function profileContent() {
  const { agency: a, reviews } = detail;
  if (tab === "overview")
    return (
      '<h3>Agency information</h3><dl class="detail-list">' +
      field("Licence", e("HL-" + a.licence)) +
      field("Status", e(a.status)) +
      field("Office area", e(a.address)) +
      field("District", e(a.city)) +
      field(
        "Phone",
        a.phone
          ? '<a href="tel:' +
              e(a.phone.replace(/[^\d+]/g, "")) +
              '">' +
              e(a.phone) +
              "</a>"
          : "",
      ) +
      field(
        "Email",
        a.email
          ? '<a href="mailto:' +
              e(encodeURIComponent(a.email)) +
              '">' +
              e(a.email) +
              "</a>"
          : "",
      ) +
      "</dl>" +
      (isHttp(a.source)
        ? '<a class="source-link" target="_blank" rel="noopener" href="' +
          e(a.source) +
          '">Official agency profile ' +
          icon("link") +
          "</a>"
        : "")
    );
  if (tab === "reviews") {
    const mine = reviews.find((r) => r.mine),
      avg = reviews.length
        ? (reviews.reduce((s, r) => s + r.overall, 0) / reviews.length).toFixed(
            1,
          )
        : "";
    return (
      '<div class="section-head"><h3>Pilgrim reviews</h3><button class="primary" data-edit="reviews" ' +
      (mine ? 'data-id="' + mine.id + '"' : "") +
      ">" +
      icon(mine ? "star" : "plus") +
      (mine ? "Edit my review" : "Write a review") +
      "</button></div>" +
      (reviews.length
        ? '<div class="review-summary">' +
          icon("star") +
          "<b>" +
          avg +
          " / 5</b> overall · " +
          reviews.length +
          " review" +
          (reviews.length === 1 ? "" : "s") +
          "</div>"
        : '<p class="service-empty">No reviews yet. Share your experience with this agency.</p>') +
      reviews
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
    );
  }
  const hotels = tab === "hotels",
    entries = detail[tab];
  return (
    '<div class="section-head"><h3>' +
    (hotels ? "Hotel arrangements" : "Transport arrangements") +
    '</h3><button class="primary" data-edit="' +
    tab +
    '">' +
    icon("plus") +
    (hotels ? "Add hotel" : "Add transport") +
    "</button></div>" +
    (entries.length
      ? ""
      : '<p class="service-empty">No ' +
        (hotels ? "hotel" : "transport") +
        " arrangements have been recorded for this agency.</p>") +
    entries
      .map(
        (x) =>
          '<article class="entry"><strong>' +
          e(x.name) +
          '</strong><span class="meta">' +
          e(hotels ? x.city : x.route) +
          "</span>" +
          (x.notes ? "<p>" + e(x.notes) + "</p>" : "") +
          (isHttp(x.source)
            ? '<a class="source-link" href="' +
              e(x.source) +
              '" target="_blank" rel="noopener">Package source ' +
              icon("link") +
              "</a>"
            : '<span class="meta">Community contribution</span>') +
          actions(x, tab) +
          "</article>",
      )
      .join("")
  );
}
function renderProfile() {
  const a = detail.agency;
  $("profile-body").innerHTML =
    '<div class="profile-top">' +
    closeButton() +
    '<span class="licence">' +
    icon("badge") +
    "HL-" +
    e(a.licence) +
    '</span><h2 id="profile-title">' +
    e(a.name) +
    '</h2><span class="place">' +
    icon("pin") +
    e(a.city || "District unlisted") +
    '</span></div><div class="tabs" aria-label="Profile sections">' +
    ["overview", "hotels", "transport", "reviews"]
      .map(
        (k) =>
          '<button data-tab="' +
          k +
          '" class="' +
          (k === tab ? "current" : "") +
          '" aria-pressed="' +
          (k === tab) +
          '">' +
          k[0].toUpperCase() +
          k.slice(1) +
          (k === "reviews" && detail.reviews.length
            ? " (" + detail.reviews.length + ")"
            : "") +
          "</button>",
      )
      .join("") +
    '</div><section class="profile-section">' +
    profileContent() +
    "</section>";
}
$("profile-body").addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  if (b.dataset.tab) {
    tab = b.dataset.tab;
    renderProfile();
    document.querySelector('[data-tab="' + tab + '"]').focus();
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
      renderProfile();
      const a = agencies.find((x) => x.licence === licence);
      a.reviews = detail.reviews.length;
      a.rating = a.reviews
        ? detail.reviews.reduce((s, r) => s + r.overall, 0) / a.reviews
        : null;
      render();
    } catch (err) {
      $("profile-body").innerHTML =
        '<div class="modal-pad">' +
        closeButton() +
        errorBox(err.message) +
        "</div>";
    }
  };
}
render();
load();
