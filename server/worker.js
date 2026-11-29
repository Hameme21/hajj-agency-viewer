// The build supplies assets and handleApi in the same ES module.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const id = request.headers.get("oai-authenticated-user-id");
      return handleApi(request, env, id ? "visitor:" + id : null);
    }
    if (!["GET", "HEAD"].includes(request.method))
      return new Response("Method not allowed", { status: 405 });
    const asset = assets[url.pathname === "/" ? "/index.html" : url.pathname];
    if (!Array.isArray(asset))
      return new Response("Page not found", { status: 404 });
    const [type, encoded] = asset;
    const body =
      request.method === "HEAD"
        ? null
        : Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    return new Response(body, {
      headers: {
        "Content-Type": type,
        "Cache-Control": "public, max-age=0, must-revalidate",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
      },
    });
  },
};
