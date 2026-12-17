import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "./lib/types";
import { requireUser } from "./lib/session";
import { lookupIsbn, toIsbn13 } from "./lib/isbn";
import { fail } from "./lib/errors";
import { isAllowedCoverUrl } from "./lib/covers";
import { auth } from "./routes/auth";
import { catalogues } from "./routes/catalogues";
import { books } from "./routes/books";
import { members } from "./routes/members";

const api = new Hono<AppEnv>();

api.route("/auth", auth);

/**
 * Covers from Open Library / Google Books, served from our own origin and kept in
 * Cloudflare's edge cache, so they load fast and the app's service worker can store them.
 * Public like the R2 route: only allowlisted cover hosts can be fetched.
 */
api.get("/cover-proxy", async (c) => {
  const src = c.req.query("u") ?? "";
  if (!isAllowedCoverUrl(src)) return fail(400, "Not a cover URL");
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(`https://cover-cache.internal/${encodeURIComponent(src)}`);
  const hit = await cache.match(key);
  if (hit) return hit;

  const upstream = await fetch(src, { redirect: "follow", headers: { "User-Agent": "BookCatalogue/0.1 (family book catalogue)" } });
  const type = upstream.headers.get("content-type") ?? "";
  if (!upstream.ok || !type.startsWith("image/")) return c.notFound();
  const body = await upstream.arrayBuffer();
  // Open Library answers missing covers with a tiny placeholder; treat it as no cover.
  if (body.byteLength < 1000) return c.notFound();
  const res = new Response(body, {
    headers: { "Content-Type": type, "Cache-Control": "public, max-age=31536000, immutable" },
  });
  c.executionCtx.waitUntil(cache.put(key, res.clone()));
  return res;
});

/** Cover images from R2. Keys are unguessable, so <img> tags can load them without auth headers. */
api.get("/covers/*", async (c) => {
  const key = c.req.path.replace(/^\/api\/v1\/covers\//, "");
  const obj = await c.env.COVERS?.get(key);
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType ?? "image/jpeg",
      "Cache-Control": "public, max-age=31536000, immutable",
      ETag: obj.httpEtag,
    },
  });
});

api.use("/*", requireUser);

api.get("/me", (c) => c.json({ user: c.get("user"), features: { coverUploads: Boolean(c.env.COVERS) } }));

/** ISBN lookup: Open Library, then Google Books. Results are cached at the edge for a day. */
api.get("/lookup/:isbn", async (c) => {
  const isbn13 = toIsbn13(c.req.param("isbn"));
  if (!isbn13) return fail(400, "That ISBN doesn't look right");
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request(`https://lookup.internal/isbn/${isbn13}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  const book = await lookupIsbn(isbn13, c.env.GOOGLE_BOOKS_API_KEY);
  if (!book) return c.json({ book: null, isbn13 }, 404);
  const res = c.json({ book });
  res.headers.set("Cache-Control", "public, max-age=86400");
  c.executionCtx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
});

api.route("/catalogues", catalogues);
api.route("/catalogues/:cid/books", books);
api.route("/catalogues/:cid/members", members);

const app = new Hono<AppEnv>();
app.route("/api/v1", api);
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: "Something went wrong" }, 500);
});

export default app satisfies ExportedHandler<Env>;
