import { Hono } from "hono";
import type { AppEnv } from "../lib/types";
import { requireRole } from "../lib/access";
import { fail } from "../lib/errors";
import { newId, now } from "../lib/util";

export const catalogues = new Hono<AppEnv>();

/** Catalogues the user belongs to, with their role and book counts. */
catalogues.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.name, m.role, c.created_by = m.user_id AS is_creator,
       (SELECT COUNT(*) FROM books b WHERE b.catalogue_id = c.id AND b.list = 'owned' AND b.removed_at IS NULL) AS book_count,
       (SELECT COUNT(*) FROM books b WHERE b.catalogue_id = c.id AND b.list = 'wishlist' AND b.removed_at IS NULL) AS wishlist_count
     FROM catalogues c JOIN memberships m ON m.catalogue_id = c.id
     WHERE m.user_id = ? ORDER BY m.role = 'owner' DESC, c.name`,
  )
    .bind(c.get("user").id)
    .all();
  return c.json({ catalogues: results });
});

catalogues.post("/", async (c) => {
  const { name } = await c.req.json<{ name?: string }>();
  if (!name?.trim()) return fail(400, "Name is required");
  const id = newId();
  const t = now();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO catalogues (id, name, created_by, created_at) VALUES (?, ?, ?, ?)").bind(id, name.trim(), c.get("user").id, t),
    c.env.DB.prepare("INSERT INTO memberships (catalogue_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)").bind(id, c.get("user").id, t),
  ]);
  return c.json({ catalogue: { id, name: name.trim(), role: "owner" } }, 201);
});

catalogues.patch("/:cid", async (c) => {
  const cid = c.req.param("cid");
  await requireRole(c.env.DB, cid, c.get("user").id, "owner");
  const { name } = await c.req.json<{ name?: string }>();
  if (!name?.trim()) return fail(400, "Name is required");
  await c.env.DB.prepare("UPDATE catalogues SET name = ? WHERE id = ?").bind(name.trim(), cid).run();
  return c.json({ ok: true });
});
