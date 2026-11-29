const paths = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>',
  bookmark: '<path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z"/>',
  pin: '<path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.6"/>',
  building:
    '<path d="M3 21h18M5 21V6h10v15m0-11h4v11M8 9h1m2 0h1m-4 3h1m2 0h1m-4 3h1m2 0h1m-3 6v-3h2v3"/>',
  list: '<path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/>',
  chevron: '<path d="m7 10 5 5 5-5"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  prev: '<path d="m15 6-6 6 6 6"/>',
  sort: '<path d="M3 6h13M3 11h9M3 16h5m10-9v14m-3-3 3 3 3-3"/>',
  star: '<path d="m12 3 2.7 5.9 6.5.8-4.8 4.5 1.2 6.4-5.6-3.2-5.6 3.2 1.2-6.4-4.8-4.5 6.5-.8z"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  bed: '<path d="M3 18V5m0 9h18v6m-18 0v-6m4 0V9h4a3 3 0 0 1 3 3v2m0-4h4a3 3 0 0 1 3 3v1"/>',
  bus: '<rect x="4" y="3" width="16" height="16" rx="3"/><path d="M4 12h16M7 19v2m10-2v2M7 15h2m6 0h2"/>',
  phone:
    '<path d="M4 3h4l2 5-2 2a14 14 0 0 0 6 6l2-2 5 2v4c-7 4-21-10-17-17z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/>',
  link: '<path d="M14 4h6v6m0-6L10 14m0-9H5v14h14v-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  book: '<path d="M3 4c4-1 7 0 9 2 2-2 5-3 9-2v14c-3-1-6 0-9 2-3-2-6-3-9-2zM12 6v14"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  badge:
    '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8" cy="11" r="2"/><path d="M13 10h5m-5 4h4"/>',
};
export function icon(name) {
  return (
    '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (paths[name] || "") +
    "</svg>"
  );
}
export function hydrate(root = document) {
  root.querySelectorAll("i[data-icon]").forEach((el) => {
    el.outerHTML = icon(el.dataset.icon);
  });
}
