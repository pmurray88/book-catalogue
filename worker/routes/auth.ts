import { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../lib/types";
import { fail } from "../lib/errors";
import { notifyAdminOfRequest, sendMagicLink } from "../lib/email";
import { requireUser, SESSION_COOKIE, SESSION_DAYS } from "../lib/session";
import { DAY, isEmail, MINUTE, newId, normaliseEmail, now, randomToken, sha256 } from "../lib/util";

const LINK_TTL = 15 * MINUTE;
const MAX_LINKS_PER_WINDOW = 5;

export const auth = new Hono<AppEnv>();

/** Step 1: email a one-time sign-in link. */
auth.post("/request", async (c) => {
  const body = await c.req.json<{ email?: string }>().catch(() => ({}) as { email?: string });
  const email = normaliseEmail(body.email ?? "");
  if (!isEmail(email)) return fail(400, "Enter a valid email address");

  // Access guard: existing users, the admin, people the admin invited (to the app or a
  // catalogue) and approved requests get a sign-in link. Anyone else becomes an access
  // request. The response is the same either way, so this doesn't reveal who has access.
  const db = c.env.DB;
  const admin = normaliseEmail(c.env.ADMIN_EMAIL ?? "");
  const known = await db.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first();
  const access = await db.prepare("SELECT status FROM access_requests WHERE email = ?").bind(email).first<{ status: string }>();
  const invitedByAdmin = await db
    .prepare("SELECT 1 FROM invites i JOIN users u ON u.id = i.invited_by WHERE i.email = ? AND i.accepted_at IS NULL AND u.email = ?")
    .bind(email, admin)
    .first();
  const approved = Boolean(known) || email === admin || access?.status === "approved" || Boolean(invitedByAdmin);
  if (!approved) {
    await recordAccessRequest(c.env, email, access?.status);
    return c.json({ ok: true });
  }

  const recent = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM login_tokens WHERE email = ? AND created_at > ?")
    .bind(email, now() - LINK_TTL)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_LINKS_PER_WINDOW) return fail(429, "Too many sign-in links. Try again in 15 minutes.");

  const token = randomToken();
  await c.env.DB.prepare("INSERT INTO login_tokens (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), email, now(), now() + LINK_TTL)
    .run();

  const link = `${c.env.APP_URL}/auth/verify?token=${encodeURIComponent(token)}`;
  await sendMagicLink(c.env, email, link);
  return c.json({ ok: true, ...(c.env.DEV_SHOW_LINK === "true" ? { devLink: link } : {}) });
});

/** Step 2: exchange the link token for a session. Returns the token too, for native clients. */
auth.post("/verify", async (c) => {
  const body = await c.req.json<{ token?: string }>().catch(() => ({}) as { token?: string });
  if (!body.token) return fail(400, "Missing token");
  const hash = await sha256(body.token);
  const t = now();

  // Mark used atomically so a link works exactly once.
  const claimed = await c.env.DB.prepare(
    "UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING email",
  )
    .bind(t, hash, t)
    .first<{ email: string }>();
  if (!claimed) return fail(400, "This sign-in link has expired or was already used. Request a new one.");
  const email = claimed.email;

  let user = await c.env.DB.prepare("SELECT id, email, name FROM users WHERE email = ?").bind(email).first<{ id: string }>();
  const stmts: D1PreparedStatement[] = [];
  if (!user) {
    user = { id: newId() };
    const catalogueId = newId();
    stmts.push(
      c.env.DB.prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)").bind(user.id, email, t),
      c.env.DB.prepare("INSERT INTO catalogues (id, name, created_by, created_at) VALUES (?, ?, ?, ?)").bind(catalogueId, "My books", user.id, t),
      c.env.DB.prepare("INSERT INTO memberships (catalogue_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)").bind(catalogueId, user.id, t),
    );
  }
  // Accept any pending invites for this email.
  stmts.push(
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO memberships (catalogue_id, user_id, role, created_at)
       SELECT catalogue_id, ?, role, ? FROM invites WHERE email = ? AND accepted_at IS NULL`,
    ).bind(user.id, t, email),
    c.env.DB.prepare("UPDATE invites SET accepted_at = ? WHERE email = ? AND accepted_at IS NULL").bind(t, email),
  );

  const sessionToken = randomToken();
  const expires = t + SESSION_DAYS * DAY;
  stmts.push(
    c.env.DB.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)")
      .bind(await sha256(sessionToken), user.id, t, expires, c.req.header("User-Agent")?.slice(0, 200) ?? null),
  );
  await c.env.DB.batch(stmts);

  setCookie(c, SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
  const me = await c.env.DB.prepare("SELECT id, email, name FROM users WHERE id = ?").bind(user.id).first();
  return c.json({ user: me, token: sessionToken, expiresAt: expires });
});

/** Signs out this device only. */
auth.post("/logout", requireUser, async (c) => {
  await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(c.get("sessionId")).run();
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

const ADMIN_EMAILS_PER_HOUR = 10;

/**
 * Creates or refreshes an access request. The admin is emailed only for a brand-new request
 * (repeat requests and declined addresses don't email again), and at most a few times an
 * hour overall, so a flood of fake addresses can't flood the admin's inbox.
 */
async function recordAccessRequest(env: AppEnv["Bindings"], email: string, status: string | undefined) {
  const t = now();
  if (status) {
    if (status === "pending") {
      await env.DB.prepare("UPDATE access_requests SET last_requested_at = ?, request_count = request_count + 1 WHERE email = ?").bind(t, email).run();
    }
    return;
  }
  await env.DB.prepare("INSERT INTO access_requests (email, status, requested_at, last_requested_at) VALUES (?, 'pending', ?, ?)").bind(email, t, t).run();
  if (!env.ADMIN_EMAIL) return;
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM access_requests WHERE notified_at > ?").bind(t - 60 * MINUTE).first<{ n: number }>();
  if ((recent?.n ?? 0) >= ADMIN_EMAILS_PER_HOUR) return;
  try {
    await notifyAdminOfRequest(env, email);
    await env.DB.prepare("UPDATE access_requests SET notified_at = ? WHERE email = ?").bind(t, email).run();
  } catch (err) {
    console.warn("Couldn't email the admin about an access request", err);
  }
}
