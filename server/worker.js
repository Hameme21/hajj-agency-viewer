// The build embeds public assets. Sites forwards API calls to the MySQL application.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (!env.MYSQL_API_ORIGIN || !env.ATLAS_PROXY_SECRET)
        return Response.json(
          { error: "The hosted MySQL API is not configured." },
          { status: 503 },
        );
      const upstream = new URL(env.MYSQL_API_ORIGIN);
      if (upstream.protocol !== "https:")
        return new Response("HTTPS upstream required", { status: 503 });
      if (
        request.headers.get("Origin") &&
        request.headers.get("Origin") !== url.origin
      )
        return new Response("Origin mismatch", { status: 403 });
      const headers = new Headers();
      headers.set("Authorization", "Bearer " + env.ATLAS_PROXY_SECRET);
      headers.set(
        "Content-Type",
        request.headers.get("Content-Type") || "application/json",
      );
      const id = request.headers.get("oai-authenticated-user-id");
      if (id) headers.set("X-Atlas-Visitor", id);
      const response = await fetch(
        new URL(url.pathname + url.search, upstream.origin),
        {
          method: request.method,
          headers,
          body: request.body,
          redirect: "manual",
        },
      );
      return new Response(response.body, {
        status: response.status,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      });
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
