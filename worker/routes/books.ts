import { Hono } from "hono";
import type { AppEnv } from "../lib/types";
import { requireRole } from "../lib/access";
import { fail } from "../lib/errors";
import { proxiedCover, resolveCover, storeUploadedCover, thumbOf } from "../lib/covers";
import { toIsbn10, toIsbn13 } from "../lib/isbn";
import { newId, now } from "../lib/util";

export const books = new Hono<AppEnv>();

const REASONS = ["sold", "donated", "lost", "other"] as const;
const SORTS: Record<string, string> = {
  title: "title COLLATE NOCASE ASC",
  author: "authors COLLATE NOCASE ASC, title COLLATE NOCASE ASC",
  added: "added_at DESC",
};

interface BookRow {
  id: string;
  catalogue_id: string;
  list: "owned" | "wishlist";
  isbn13: string | null;
  isbn10: string | null;
  title: string;
  authors: string;
  publisher: string | null;
  year: number | null;
  cover_key: string | null;
  cover_url: string | null;
  shop_url: string | null;
  notes: string | null;
  removed_at: number | null;
  removed_reason: string | null;
  removed_note: string | null;
  added_by: string;
  added_by_email?: string;
  added_at: number;
  updated_by: string | null;
  updated_by_email?: string | null;
  updated_at: number | null;
}

/** API shape: camelCase, authors as an array, and a ready-to-use cover URL. */
const toJson = (b: BookRow) => ({
  id: b.id,
  catalogueId: b.catalogue_id,
  list: b.list,
  isbn13: b.isbn13,
  isbn10: b.isbn10,
  title: b.title,
  authors: JSON.parse(b.authors) as string[],
  publisher: b.publisher,
  year: b.year,
  coverUrl: b.cover_key ? `/api/v1/covers/${b.cover_key}` : b.cover_url ? proxiedCover(b.cover_url) : null,
  coverThumbUrl: b.cover_key ? `/api/v1/covers/${b.cover_key}` : b.cover_url ? proxiedCover(thumbOf(b.cover_url)) : null,
  shopUrl: b.shop_url,
  notes: b.notes,
  removed: b.removed_at ? { at: b.removed_at, reason: b.removed_reason, note: b.removed_note } : null,
  addedBy: b.added_by_email ?? b.added_by,
  addedAt: b.added_at,
  updatedBy: b.updated_by_email ?? b.updated_by,
  updatedAt: b.updated_at,
});

const SELECT = `SELECT b.*, ua.email AS added_by_email, uu.email AS updated_by_email
  FROM books b JOIN users ua ON ua.id = b.added_by LEFT JOIN users uu ON uu.id = b.updated_by`;

interface BookInput {
  list?: "owned" | "wishlist";
  isbn?: string | null;
  title?: string;
  authors?: string[];
  publisher?: string | null;
  year?: number | null;
  coverUrl?: string | null; // remote cover to copy into R2
  shopUrl?: string | null;
  notes?: string | null;
}

const cleanUrl = (u?: string | null) => {
  if (!u?.trim()) return null;
  try {
    const url = new URL(u.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return fail(400, "Shop link must be a web address");
  }
};

async function findDuplicate(db: D1Database, cid: string, isbn13: string | null, excludeId?: string) {
  if (!isbn13) return null;
  return db
    .prepare("SELECT id, list, title FROM books WHERE catalogue_id = ? AND isbn13 = ? AND removed_at IS NULL AND id != ?")
    .bind(cid, isbn13, excludeId ?? "")
    .first<{ id: string; list: string; title: string }>();
}

/** List books. ?list=owned|wishlist, ?removed=1 for the Removed view, ?q= search, ?sort=title|author|added */
books.get("/", async (c) => {
  const cid = c.req.param("cid")!;
  await requireRole(c.env.DB, cid, c.get("user").id, "viewer");
  const list = c.req.query("list") === "wishlist" ? "wishlist" : "owned";
  const removed = c.req.query("removed") === "1";
  const q = c.req.query("q")?.trim();
  const sort = SORTS[c.req.query("sort") ?? "added"] ?? SORTS.added;

  let sql = `${SELECT} WHERE b.catalogue_id = ? AND b.removed_at IS ${removed ? "NOT NULL" : "NULL"}`;
  const params: unknown[] = [cid];
  if (!removed) {
    sql += " AND b.list = ?";
    params.push(list);
  }
  if (q) {
    sql += " AND (b.title LIKE ? OR b.authors LIKE ? OR b.isbn13 = ? OR b.isbn10 = ?)";
    const digits = q.replace(/[^0-9Xx]/g, "");
    params.push(`%${q}%`, `%${q}%`, toIsbn13(digits) ?? digits, digits);
  }
  sql += ` ORDER BY ${removed ? "b.removed_at DESC" : sort.replace(/(^|, )/g, "$1b.")}`;
  const { results } = await c.env.DB.prepare(sql).bind(...params).all<BookRow>();
  return c.json({ books: results.map(toJson) });
});

/** Is this ISBN already in the catalogue or wishlist? Used to warn before adding. */
books.get("/check", async (c) => {
  const cid = c.req.param("cid")!;
  await requireRole(c.env.DB, cid, c.get("user").id, "viewer");
  const isbn13 = toIsbn13(c.req.query("isbn") ?? "");
  return c.json({ duplicate: await findDuplicate(c.env.DB, cid, isbn13) });
});

books.post("/", async (c) => {
  const cid = c.req.param("cid")!;
  const user = c.get("user");
  await requireRole(c.env.DB, cid, user.id, "editor");
  const input = await c.req.json<BookInput>();
  if (!input.title?.trim()) return fail(400, "Title is required");

  const isbn13 = input.isbn ? toIsbn13(input.isbn) : null;
  if (input.isbn && !isbn13) return fail(400, "That ISBN doesn't look right");

  const id = newId();
  const cover = await resolveCover(c.env.COVERS, id, input.coverUrl);
  await c.env.DB.prepare(
    `INSERT INTO books (id, catalogue_id, list, isbn13, isbn10, title, authors, publisher, year, cover_key, cover_url, shop_url, notes, added_by, added_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      cid,
      input.list === "wishlist" ? "wishlist" : "owned",
      isbn13,
      isbn13 ? toIsbn10(isbn13) : null,
      input.title.trim(),
      JSON.stringify((input.authors ?? []).map((a) => a.trim()).filter(Boolean)),
      input.publisher?.trim() || null,
      input.year ?? null,
      cover.cover_key,
      cover.cover_url,
      cleanUrl(input.shopUrl),
      input.notes?.trim() || null,
      user.id,
      now(),
    )
    .run();
  const row = await c.env.DB.prepare(`${SELECT} WHERE b.id = ?`).bind(id).first<BookRow>();
  return c.json({ book: toJson(row!) }, 201);
});

async function loadBook(c: { env: AppEnv["Bindings"] }, cid: string, bid: string) {
  const row = await c.env.DB.prepare(`${SELECT} WHERE b.id = ? AND b.catalogue_id = ?`).bind(bid, cid).first<BookRow>();
  return row ?? fail(404, "Book not found");
}

books.get("/:bid", async (c) => {
  const cid = c.req.param("cid")!;
  await requireRole(c.env.DB, cid, c.get("user").id, "viewer");
  return c.json({ book: toJson(await loadBook(c, cid, c.req.param("bid"))) });
});

books.patch("/:bid", async (c) => {
  const cid = c.req.param("cid")!;
  const bid = c.req.param("bid");
  const user = c.get("user");
  await requireRole(c.env.DB, cid, user.id, "editor");
  const existing = await loadBook(c, cid, bid);
  const input = await c.req.json<BookInput>();

  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, v: unknown) => {
    sets.push(`${col} = ?`);
    params.push(v);
  };
  if (input.title !== undefined) {
    if (!input.title.trim()) return fail(400, "Title is required");
    set("title", input.title.trim());
  }
  if (input.isbn !== undefined) {
    const isbn13 = input.isbn ? toIsbn13(input.isbn) : null;
    if (input.isbn && !isbn13) return fail(400, "That ISBN doesn't look right");
    set("isbn13", isbn13);
    set("isbn10", isbn13 ? toIsbn10(isbn13) : null);
  }
  if (input.authors !== undefined) set("authors", JSON.stringify(input.authors.map((a) => a.trim()).filter(Boolean)));
  if (input.publisher !== undefined) set("publisher", input.publisher?.trim() || null);
  if (input.year !== undefined) set("year", input.year);
  if (input.shopUrl !== undefined) set("shop_url", cleanUrl(input.shopUrl));
  if (input.notes !== undefined) set("notes", input.notes?.trim() || null);
  if (input.list !== undefined) set("list", input.list === "wishlist" ? "wishlist" : "owned");
  if (input.coverUrl !== undefined) {
    const cover = await resolveCover(c.env.COVERS, bid, input.coverUrl);
    set("cover_key", cover.cover_key);
    set("cover_url", cover.cover_url);
  }
  if (!sets.length) return c.json({ book: toJson(existing) });
  set("updated_by", user.id);
  set("updated_at", now());
  await c.env.DB.prepare(`UPDATE books SET ${sets.join(", ")} WHERE id = ?`).bind(...params, bid).run();
  if (existing.cover_key && input.coverUrl !== undefined) await c.env.COVERS?.delete(existing.cover_key);
  return c.json({ book: toJson(await loadBook(c, cid, bid)) });
});

/** Upload a photo of the cover (multipart field "cover"). */
books.put("/:bid/cover", async (c) => {
  const cid = c.req.param("cid")!;
  const bid = c.req.param("bid");
  const user = c.get("user");
  await requireRole(c.env.DB, cid, user.id, "editor");
  const existing = await loadBook(c, cid, bid);
  if (!c.env.COVERS) return fail(400, "Cover photos aren't turned on yet");
  const form = await c.req.formData();
  const file = form.get("cover");
  if (!(file instanceof File)) return fail(400, "No image uploaded");
  const key = await storeUploadedCover(c.env.COVERS, bid, file);
  if (!key) return fail(400, "Upload an image under 5 MB");
  await c.env.DB.prepare("UPDATE books SET cover_key = ?, cover_url = NULL, updated_by = ?, updated_at = ? WHERE id = ?").bind(key, user.id, now(), bid).run();
  if (existing.cover_key) await c.env.COVERS.delete(existing.cover_key);
  return c.json({ book: toJson(await loadBook(c, cid, bid)) });
});

/** One tap "Bought": moves a wishlist item into the catalogue. */
books.post("/:bid/bought", async (c) => {
  const cid = c.req.param("cid")!;
  const bid = c.req.param("bid");
  const user = c.get("user");
  await requireRole(c.env.DB, cid, user.id, "editor");
  const existing = await loadBook(c, cid, bid);
  if (existing.list !== "wishlist") return fail(409, "This book is already in the catalogue");
  await c.env.DB.prepare("UPDATE books SET list = 'owned', added_at = ?, updated_by = ?, updated_at = ? WHERE id = ?")
    .bind(now(), user.id, now(), bid)
    .run();
  return c.json({ book: toJson(await loadBook(c, cid, bid)) });
});

/** Soft remove with a reason; the book moves to the Removed view and can be restored. */
books.post("/:bid/remove", async (c) => {
  const cid = c.req.param("cid")!;
  const bid = c.req.param("bid");
  const user = c.get("user");
  await requireRole(c.env.DB, cid, user.id, "editor");
  await loadBook(c, cid, bid);
  const { reason, note } = await c.req.json<{ reason?: string; note?: string }>();
  if (!REASONS.includes(reason as (typeof REASONS)[number])) return fail(400, "Pick a reason: sold, donated, lost or other");
  await c.env.DB.prepare("UPDATE books SET removed_at = ?, removed_reason = ?, removed_note = ?, updated_by = ?, updated_at = ? WHERE id = ?")
    .bind(now(), reason, note?.trim() || null, user.id, now(), bid)
    .run();
  return c.json({ ok: true });
});

books.post("/:bid/restore", async (c) => {
  const cid = c.req.param("cid")!;
  const bid = c.req.param("bid");
  const user = c.get("user");
  await requireRole(c.env.DB, cid, user.id, "editor");
  await loadBook(c, cid, bid);
  await c.env.DB.prepare("UPDATE books SET removed_at = NULL, removed_reason = NULL, removed_note = NULL, updated_by = ?, updated_at = ? WHERE id = ?")
    .bind(user.id, now(), bid)
    .run();
  return c.json({ book: toJson(await loadBook(c, cid, bid)) });
});

/** Wishlist items are deleted outright (they were never owned); owned books use /remove. */
books.delete("/:bid", async (c) => {
  const cid = c.req.param("cid")!;
  const bid = c.req.param("bid");
  await requireRole(c.env.DB, cid, c.get("user").id, "editor");
  const existing = await loadBook(c, cid, bid);
  if (existing.list !== "wishlist") return fail(409, "Use remove for books in the catalogue");
  await c.env.DB.prepare("DELETE FROM books WHERE id = ?").bind(bid).run();
  if (existing.cover_key) await c.env.COVERS?.delete(existing.cover_key);
  return c.json({ ok: true });
});
