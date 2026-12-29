import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../lib/types";
import { fail } from "../lib/errors";
import { sendWelcome } from "../lib/email";
import { isEmail, normaliseEmail, now } from "../lib/util";

export const isAdmin = (env: AppEnv["Bindings"], email: string) =>
  Boolean(env.ADMIN_EMAIL) && normaliseEmail(env.ADMIN_EMAIL!) === normaliseEmail(email);

const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!isAdmin(c.env, c.get("user").email)) return fail(404, "Not found");
  await next();
});

export const admin = new Hono<AppEnv>();
admin.use("/*", requireAdmin);

/** Pending requests first, then recent decisions. */
admin.get("/access", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT email, status, source, requested_at AS requestedAt, last_requested_at AS lastRequestedAt,
            request_count AS requestCount, decided_at AS decidedAt
     FROM access_requests
     ORDER BY status = 'pending' DESC, COALESCE(decided_at, last_requested_at) DESC
     LIMIT 200`,
  ).all();
  return c.json({ requests: results });
});

async function decide(c: { env: AppEnv["Bindings"]; get: (k: "user") => { id: string } }, email: string, status: "approved" | "declined") {
  const row = await c.env.DB.prepare("SELECT status FROM access_requests WHERE email = ?").bind(email).first<{ status: string }>();
  if (!row) return fail(404, "No request from that address");
  await c.env.DB.prepare("UPDATE access_requests SET status = ?, decided_at = ?, decided_by = ? WHERE email = ?")
    .bind(status, now(), c.get("user").id, email)
    .run();
  return row.status;
}

admin.post("/access/:email/approve", async (c) => {
  const email = normaliseEmail(c.req.param("email"));
  const before = await decide(c, email, "approved");
  let emailSent = true;
  if (before !== "approved") {
    try {
      await sendWelcome(c.env, email, "approved");
    } catch (err) {
      console.warn("Approval email failed", err);
      emailSent = false;
    }
  }
  return c.json({ ok: true, emailSent });
});

/** Declined addresses can ask again without emailing the admin; they still can't sign in. */
admin.post("/access/:email/decline", async (c) => {
  await decide(c, normaliseEmail(c.req.param("email")), "declined");
  return c.json({ ok: true });
});

/**
 * Invite someone to the app itself (no catalogue). They're approved straight away and
 * emailed a link to sign in, where they get their own empty catalogue. Approves any
 * pending request from the same address.
 */
admin.post("/invite", async (c) => {
  const body = await c.req.json<{ email?: string }>().catch(() => ({}) as { email?: string });
  const email = normaliseEmail(body.email ?? "");
  if (!isEmail(email)) return fail(400, "Enter a valid email address");
  const known = await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first();
  if (known) return fail(409, `${email} already uses the app`);
  const t = now();
  await c.env.DB.prepare(
    `INSERT INTO access_requests (email, status, requested_at, last_requested_at, request_count, decided_at, decided_by, source)
     VALUES (?, 'approved', ?, ?, 0, ?, ?, 'invite')
     ON CONFLICT(email) DO UPDATE SET status = 'approved', decided_at = excluded.decided_at, decided_by = excluded.decided_by`,
  )
    .bind(email, t, t, t, c.get("user").id)
    .run();
  let emailSent = true;
  try {
    await sendWelcome(c.env, email, "invited");
  } catch (err) {
    console.warn("App invite email failed", err);
    emailSent = false;
  }
  return c.json({ ok: true, emailSent }, 201);
});
