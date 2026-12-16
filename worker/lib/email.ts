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
