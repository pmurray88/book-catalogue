import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "./lib/types";
import { requireUser } from "./lib/session";
import { lookupIsbn, searchBooks, toIsbn13 } from "./lib/isbn";
import { fail } from "./lib/errors";
import { isAllowedCoverUrl } from "./lib/covers";
import { auth } from "./routes/auth";
import { catalogues } from "./routes/catalogues";
import { books } from "./routes/books";
import { members } from "./routes/members";
import { admin, isAdmin } from "./routes/admin";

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

api.get("/me", async (c) => {
  const user = c.get("user");
  const admin = isAdmin(c.env, user.email);
  const pending = admin
    ? ((await c.env.DB.prepare("SELECT COUNT(*) AS n FROM access_requests WHERE status = 'pending'").first<{ n: number }>())?.n ?? 0)
    : 0;
  return c.json({ user, features: { coverUploads: Boolean(c.env.COVERS) }, admin: admin ? { pendingRequests: pending } : null });
});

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

/** Title/author search for adding books you don't have in hand. Cached at the edge for a day. */
api.get("/search", async (c) => {
  const q = (c.req.query("q") ?? "").trim().replace(/\s+/g, " ");
  if (q.length < 2) return fail(400, "Type at least two letters");
  if (q.length > 120) return fail(400, "That search is too long");
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request(`https://lookup.internal/search/${encodeURIComponent(q.toLowerCase())}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  const results = await searchBooks(q, c.env.GOOGLE_BOOKS_API_KEY);
  const res = c.json({ results });
  if (results.length) {
    res.headers.set("Cache-Control", "public, max-age=86400");
    c.executionCtx.waitUntil(cache.put(cacheKey, res.clone()));
  }
  return res;
});

api.route("/catalogues", catalogues);
api.route("/catalogues/:cid/books", books);
api.route("/catalogues/:cid/members", members);
api.route("/admin", admin);

const app = new Hono<AppEnv>();
app.route("/api/v1", api);
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: "Something went wrong" }, 500);
});

export default app satisfies ExportedHandler<Env>;
