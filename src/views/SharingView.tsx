import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type Catalogue, type Invite, type Member, type Role } from "../api";
import { navigate } from "../router";

const ROLE_LABEL: Record<Role, string> = { owner: "Owner", editor: "Editor", viewer: "Viewer" };
const ROLE_HINT: Record<Role, string> = {
  owner: "Can do everything, including sharing",
  editor: "Can add, edit and remove books",
  viewer: "Can browse, but not change anything",
};

export default function SharingView({ catalogue, onChanged }: { catalogue: Catalogue; onChanged: () => void }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"viewer" | "editor">("viewer");
  const [name, setName] = useState(catalogue.name);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const isOwner = catalogue.role === "owner";

  const load = useCallback(() => {
    api
      .members(catalogue.id)
      .then((r) => {
        setMembers(r.members);
        setInvites(r.invites);
      })
      .catch((e) => setMessage({ kind: "error", text: e.message }));
  }, [catalogue.id]);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await fn();
      if (text) setMessage({ kind: "success", text });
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
    run(async () => {
      const r = await api.invite(catalogue.id, email, role);
      const who = email;
      setEmail("");
      if (r.added) return `${who} already had an account, so they've been added as ${ROLE_LABEL[role].toLowerCase()}.`;
      return r.emailSent
        ? `Invite sent to ${who}. They'll see this catalogue when they sign in with that email.`
        : `Invite saved for ${who}, but the email couldn't be sent. They'll still see this catalogue when they sign in with that email.`;
    });
  };

  return (
    <main className="page">
      <header className="page-header">
        <button className="link" onClick={() => navigate("/")}>
          ‹ Back
        </button>
        <h1>Sharing</h1>
      </header>

      {message && (
        <p className={message.kind} role={message.kind === "error" ? "alert" : "status"}>
          {message.text}
        </p>
      )}

      {isOwner && (
        <form
          className="row section"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await api.renameCatalogue(catalogue.id, name);
              return "Catalogue renamed.";
            });
          }}
        >
          <label className="grow">
            Catalogue name
            <input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {name.trim() !== catalogue.name && (
            <button type="submit" disabled={busy}>
              Save
            </button>
          )}
        </form>
      )}

      {isOwner && (
        <form className="stack section" onSubmit={invite}>
          <h2>Invite someone</h2>
          <label>
            Their email
            <input type="email" inputMode="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <fieldset>
            <legend>What can they do?</legend>
            <div className="chips">
              {(["viewer", "editor"] as const).map((r) => (
                <label key={r} className={`chip ${role === r ? "selected" : ""}`}>
                  <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} />
                  {ROLE_LABEL[r]}
                </label>
              ))}
            </div>
            <p className="muted hint">{ROLE_HINT[role]}</p>
          </fieldset>
          <button type="submit" disabled={busy}>
            {busy ? "Sending…" : "Send invite"}
          </button>
        </form>
      )}

      <section className="section">
        <h2>People with access</h2>
        {members === null && <p className="muted">Loading…</p>}
        <ul className="people">
          {members?.map((m) => (
            <li key={m.userId}>
              <div className="person">
                <strong>{m.isYou ? `${m.email} (you)` : m.email}</strong>
                {isOwner && !m.isYou ? (
                  <select
                    aria-label={`Role for ${m.email}`}
                    value={m.role}
                    disabled={busy}
                    onChange={(e) => run(() => api.setRole(catalogue.id, m.userId, e.target.value as Role).then(() => `${m.email} is now ${ROLE_LABEL[e.target.value as Role].toLowerCase()}.`))}
                  >
                    {(["owner", "editor", "viewer"] as Role[]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="muted">{ROLE_LABEL[m.role]}</span>
                )}
              </div>
              {isOwner && !m.isYou && (
                <button
                  className="danger small"
                  disabled={busy}
                  onClick={() =>
                    confirm(`Remove ${m.email}'s access to this catalogue?`) &&
                    run(() => api.removeMember(catalogue.id, m.userId).then(() => `${m.email} no longer has access.`))
                  }
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {isOwner && invites.length > 0 && (
        <section className="section">
          <h2>Waiting to sign in</h2>
          <ul className="people">
            {invites.map((i) => (
              <li key={i.id}>
                <div className="person">
                  <strong>{i.email}</strong>
                  <span className="muted">{ROLE_LABEL[i.role]}, invited</span>
                </div>
                <button
                  className="danger small"
                  disabled={busy}
                  onClick={() => run(() => api.cancelInvite(catalogue.id, i.id).then(() => `Invite to ${i.email} cancelled.`))}
                >
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!isOwner && members && (
        <section className="section">
          <button
            className="danger"
            disabled={busy}
            onClick={() => {
              const me = members.find((m) => m.isYou);
              if (me && confirm(`Leave “${catalogue.name}”? You'll need a new invite to see it again.`)) {
                run(async () => {
                  await api.removeMember(catalogue.id, me.userId);
                  localStorage.removeItem("catalogue");
                  navigate("/");
                });
              }
            }}
          >
            Leave this catalogue
          </button>
        </section>
      )}
    </main>
  );
}
