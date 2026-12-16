import type { AppEnv } from "./types";

/**
 * Sends the sign-in email. Uses Resend when RESEND_API_KEY is set; otherwise
 * logs the link (local development).
 */
export async function sendMagicLink(env: AppEnv["Bindings"], to: string, link: string): Promise<void> {
  if (!env.RESEND_API_KEY) {
    console.log(`[magic link] ${to}: ${link}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to,
      subject: "Your Book Catalogue sign-in link",
      text: `Tap this link to sign in to Book Catalogue:\n\n${link}\n\nIt works once and expires in 15 minutes. If you didn't ask for it, you can ignore this email.`,
      html: `<p>Tap the button to sign in to Book Catalogue.</p><p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#1f4e79;color:#fff;border-radius:8px;text-decoration:none">Sign in</a></p><p style="color:#555">It works once and expires in 15 minutes. If you didn't ask for it, you can ignore this email.</p>`,
    }),
  });
  if (!res.ok) throw new Error(`Email send failed: ${res.status} ${await res.text()}`);
}

const ROLE_TEXT = { editor: "add and edit books", viewer: "browse the books and wishlist" } as const;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Tells someone they've been given access. They accept simply by signing in with this email. */
export async function sendInvite(
  env: AppEnv["Bindings"],
  to: string,
  opts: { inviter: string; catalogue: string; role: "editor" | "viewer" },
): Promise<void> {
  const link = `${env.APP_URL}/login?email=${encodeURIComponent(to)}`;
  const what = ROLE_TEXT[opts.role];
  if (!env.RESEND_API_KEY) {
    console.log(`[invite] ${to} -> ${opts.catalogue} as ${opts.role}: ${link}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to,
      subject: `${opts.inviter} shared “${opts.catalogue}” with you`,
      text: `${opts.inviter} has invited you to “${opts.catalogue}” on Book Catalogue, where you can ${what}.\n\nSign in with this email address to see it:\n${link}`,
      html: `<p>${escapeHtml(opts.inviter)} has invited you to <strong>${escapeHtml(opts.catalogue)}</strong> on Book Catalogue, where you can ${what}.</p><p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#1f4e79;color:#fff;border-radius:8px;text-decoration:none">Open Book Catalogue</a></p><p style="color:#555">Sign in with this email address (${escapeHtml(to)}) and it will be waiting for you.</p>`,
    }),
  });
  if (!res.ok) throw new Error(`Invite email failed: ${res.status} ${await res.text()}`);
}
