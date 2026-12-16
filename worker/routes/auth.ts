import { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../lib/types";
import { fail } from "../lib/errors";
import { sendMagicLink } from "../lib/email";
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

  const allowed = c.env.ALLOWED_EMAILS.split(",").map(normaliseEmail).filter(Boolean);
  const invited = await c.env.DB.prepare("SELECT 1 FROM invites WHERE email = ? AND accepted_at IS NULL").bind(email).first();
  const known = await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first();
  if (allowed.length && !allowed.includes(email) && !invited && !known) {
    // Same response as success, so the endpoint doesn't reveal who has access.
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
