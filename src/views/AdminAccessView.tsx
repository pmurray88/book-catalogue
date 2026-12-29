import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type AccessRequest } from "../api";
import { navigate } from "../router";

const fmt = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Admin-only: approve or decline access requests, and invite people to the app. */
export default function AdminAccessView({ onChanged }: { onChanged: () => void }) {
  const [requests, setRequests] = useState<AccessRequest[] | null>(null);
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .accessRequests()
      .then((r) => setRequests(r.requests))
      .catch((e) => setMessage({ kind: "error", text: e.message }));
  }, []);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ kind: "success", text: await fn() });
      load();
      onChanged();
    } catch (e) {
      setMessage({ kind: "error", text: e instanceof ApiError ? e.message : "Something went wrong" });
    } finally {
      setBusy(false);
    }
  };

  const invite = (e: FormEvent) => {
    e.preventDefault();
    const who = email.trim();
    run(async () => {
      const r = await api.inviteToApp(who);
      setEmail("");
      return r.emailSent ? `${who} is invited and has been emailed a link to sign in.` : `${who} is approved, but the email couldn't be sent. Tell them to sign in at this site.`;
    });
  };

  const pending = requests?.filter((r) => r.status === "pending") ?? [];
  const decided = requests?.filter((r) => r.status !== "pending") ?? [];

  return (
    <main className="page">
      <header className="page-header">
        <button className="link" onClick={() => navigate("/")}>
          ‹ Back
        </button>
        <h1>Access</h1>
      </header>

      {message && (
        <p className={message.kind} role={message.kind === "error" ? "alert" : "status"}>
          {message.text}
        </p>
      )}

      <section className="section">
        <h2>Waiting for approval</h2>
        {requests === null && <p className="muted">Loading…</p>}
        {requests && pending.length === 0 && <p className="muted">No one is waiting.</p>}
        <ul className="people">
          {pending.map((r) => (
            <li key={r.email}>
              <div className="person">
                <strong>{r.email}</strong>
                <span className="muted">
                  Asked {fmt(r.requestedAt)}
                  {r.requestCount > 1 ? `, ${r.requestCount} times` : ""}
                </span>
              </div>
              <div className="stack-tight">
                <button className="small" disabled={busy} onClick={() => run(() => api.approveAccess(r.email).then((x) => (x.emailSent ? `${r.email} is approved and has been emailed.` : `${r.email} is approved, but the email couldn't be sent.`)))}>
                  Approve
                </button>
                <button className="danger small" disabled={busy} onClick={() => run(() => api.declineAccess(r.email).then(() => `${r.email} was declined.`))}>
                  Decline
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <form className="stack section" onSubmit={invite}>
        <h2>Invite someone to the app</h2>
        <p className="muted hint">They'll be approved straight away and get their own empty catalogue. To share one of your catalogues, use Share this catalogue instead.</p>
        <label>
          Their email
          <input type="email" inputMode="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <button type="submit" disabled={busy}>
          {busy ? "Sending…" : "Send invite"}
        </button>
      </form>

      {decided.length > 0 && (
        <section className="section">
          <h2>Recent decisions</h2>
          <ul className="people">
            {decided.map((r) => (
              <li key={r.email}>
                <div className="person">
                  <strong>{r.email}</strong>
                  <span className="muted">
                    {r.status === "approved" ? (r.source === "invite" ? "Invited" : "Approved") : "Declined"}
                    {r.decidedAt ? ` ${fmt(r.decidedAt)}` : ""}
                  </span>
                </div>
                {r.status === "declined" && (
                  <button className="small" disabled={busy} onClick={() => run(() => api.approveAccess(r.email).then(() => `${r.email} is approved and has been emailed.`))}>
                    Approve
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
