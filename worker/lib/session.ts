import { createMiddleware } from "hono/factory";
import { getCookie } from "hono/cookie";
import type { AppEnv, User } from "./types";
import { fail } from "./errors";
import { now, sha256 } from "./util";

export const SESSION_COOKIE = "bc_session";
export const SESSION_DAYS = 60;

/** Reads the session from a Bearer token (native apps) or the session cookie (web). */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header("Authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : getCookie(c, SESSION_COOKIE);
  if (!token) return fail(401, "Not signed in");
  const sessionId = await sha256(token);
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > ?`,
  )
    .bind(sessionId, now())
    .first<User>();
  if (!row) return fail(401, "Session expired");
  c.set("user", row);
  c.set("sessionId", sessionId);
  await next();
});
