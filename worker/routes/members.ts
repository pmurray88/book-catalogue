import { Hono } from "hono";
import type { AppEnv, Role } from "../lib/types";
import { requireRole } from "../lib/access";
import { fail } from "../lib/errors";
import { sendInvite } from "../lib/email";
import { isEmail, newId, normaliseEmail, now } from "../lib/util";

export const members = new Hono<AppEnv>();

const ROLES: Role[] = ["owner", "editor", "viewer"];

async function ownerCount(db: D1Database, cid: string) {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM memberships WHERE catalogue_id = ? AND role = 'owner'").bind(cid).first<{ n: number }>();
  return r?.n ?? 0;
}

/** Members of the catalogue. Pending invites are included for owners only. */
members.get("/", async (c) => {
  const cid = c.req.param("cid")!;
  const me = c.get("user");
  const role = await requireRole(c.env.DB, cid, me.id, "viewer");
  const { results: people } = await c.env.DB.prepare(
    `SELECT u.id AS userId, u.email, m.role, m.created_at AS joinedAt
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.catalogue_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, u.email`,
  )
    .bind(cid)
    .all<{ userId: string; email: string; role: Role; joinedAt: number }>();
  const invites =
    role === "owner"
      ? (
          await c.env.DB.prepare("SELECT id, email, role, created_at AS createdAt FROM invites WHERE catalogue_id = ? AND accepted_at IS NULL ORDER BY created_at DESC")
            .bind(cid)
            .all()
        ).results
      : [];
  return c.json({ members: people.map((p) => ({ ...p, isYou: p.userId === me.id })), invites, yourRole: role });
});

/**
 * Invite someone by email as editor or viewer. If they already have an account they're
 * added straight away; otherwise the invite waits until they first sign in with that email.
 */
members.post("/invites", async (c) => {
  const cid = c.req.param("cid")!;
  const me = c.get("user");
  await requireRole(c.env.DB, cid, me.id, "owner");
  const body = await c.req.json<{ email?: string; role?: string }>();
  const email = normaliseEmail(body.email ?? "");
  if (!isEmail(email)) return fail(400, "Enter a valid email address");
  if (body.role !== "editor" && body.role !== "viewer") return fail(400, "Choose Viewer or Editor");

  const existing = await c.env.DB.prepare(
    "SELECT u.id, m.role FROM users u LEFT JOIN memberships m ON m.user_id = u.id AND m.catalogue_id = ? WHERE u.email = ?",
  )
    .bind(cid, email)
    .first<{ id: string; role: Role | null }>();
  if (existing?.role) return fail(409, `${email} already has access to this catalogue`);

  const t = now();
  if (existing) {
    await c.env.DB.prepare("INSERT INTO memberships (catalogue_id, user_id, role, created_at) VALUES (?, ?, ?, ?)").bind(cid, existing.id, body.role, t).run();
  } else {
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM invites WHERE catalogue_id = ? AND email = ? AND accepted_at IS NULL").bind(cid, email),
      c.env.DB.prepare("INSERT INTO invites (id, catalogue_id, email, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(newId(), cid, email, body.role, me.id, t),
    ]);
  }

  const catalogue = await c.env.DB.prepare("SELECT name FROM catalogues WHERE id = ?").bind(cid).first<{ name: string }>();
  let emailSent = true;
  try {
    await sendInvite(c.env, email, { inviter: me.email, catalogue: catalogue?.name ?? "a catalogue", role: body.role });
  } catch (err) {
    console.warn("Invite email failed", err);
    emailSent = false;
  }
  return c.json({ added: Boolean(existing), emailSent }, 201);
});

members.delete("/invites/:inviteId", async (c) => {
  const cid = c.req.param("cid")!;
  await requireRole(c.env.DB, cid, c.get("user").id, "owner");
  await c.env.DB.prepare("DELETE FROM invites WHERE id = ? AND catalogue_id = ? AND accepted_at IS NULL").bind(c.req.param("inviteId"), cid).run();
  return c.json({ ok: true });
});

/** Change someone's role. Takes effect on their next request, since every request re-checks the role. */
members.patch("/:userId", async (c) => {
  const cid = c.req.param("cid")!;
  const target = c.req.param("userId");
  await requireRole(c.env.DB, cid, c.get("user").id, "owner");
  const { role } = await c.req.json<{ role?: Role }>();
  if (!role || !ROLES.includes(role)) return fail(400, "Unknown role");
  const current = await c.env.DB.prepare("SELECT role FROM memberships WHERE catalogue_id = ? AND user_id = ?").bind(cid, target).first<{ role: Role }>();
  if (!current) return fail(404, "That person isn't a member");
  if (current.role === "owner" && role !== "owner" && (await ownerCount(c.env.DB, cid)) <= 1) {
    return fail(409, "A catalogue needs at least one owner");
  }
  await c.env.DB.prepare("UPDATE memberships SET role = ? WHERE catalogue_id = ? AND user_id = ?").bind(role, cid, target).run();
  return c.json({ ok: true });
});

/** Remove someone (owners), or leave the catalogue yourself (anyone). */
members.delete("/:userId", async (c) => {
  const cid = c.req.param("cid")!;
  const target = c.req.param("userId");
  const me = c.get("user");
  await requireRole(c.env.DB, cid, me.id, target === me.id ? "viewer" : "owner");
  const current = await c.env.DB.prepare("SELECT role FROM memberships WHERE catalogue_id = ? AND user_id = ?").bind(cid, target).first<{ role: Role }>();
  if (!current) return fail(404, "That person isn't a member");
  if (current.role === "owner" && (await ownerCount(c.env.DB, cid)) <= 1) return fail(409, "A catalogue needs at least one owner");
  await c.env.DB.prepare("DELETE FROM memberships WHERE catalogue_id = ? AND user_id = ?").bind(cid, target).run();
  return c.json({ ok: true });
});
