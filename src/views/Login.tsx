import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "../api";
import { navigate } from "../router";

export function LoginView() {
  const [email, setEmail] = useState(() => new URLSearchParams(location.search).get("email") ?? "");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const [devLink, setDevLink] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setState("sending");
    try {
      const res = await api.requestLink(email);
      setDevLink(res.devLink ?? null);
      setState("sent");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
      setState("idle");
    }
  };

  return (
    <main className="centered">
      <img src="/icon.svg" alt="" width={72} height={72} />
      <h1>Book Catalogue</h1>
      {state === "sent" ? (
        <div className="stack">
          <p>
            Check your email at <strong>{email}</strong>.
          </p>
          <p>
            If you already have access, we've sent you a sign-in link. Open it on this device; it works once and expires in 15 minutes.
          </p>
          <p>
            If you're new, your request has been sent for approval, and you'll get an email once you're approved.
          </p>
          {devLink && (
            <a className="button" href={devLink}>
              Sign in (development link)
            </a>
          )}
          <button className="secondary" onClick={() => setState("idle")}>
            Use a different email
          </button>
        </div>
      ) : (
        <form className="stack" onSubmit={submit}>
          <p>Enter your email to sign in or ask for access. No password needed.</p>
          <label>
            Email
            <input type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" disabled={state === "sending"}>
            {state === "sending" ? "Sending…" : "Continue"}
          </button>
        </form>
      )}
    </main>
  );
}

export function VerifyView({ onSignedIn }: { onSignedIn: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // StrictMode runs effects twice; the link only works once.
    started.current = true;
    const token = new URLSearchParams(location.search).get("token");
    if (!token) return setError("This sign-in link is incomplete.");
    api
      .verify(token)
      .then(() => {
        onSignedIn();
        navigate("/", true);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Something went wrong"));
  }, [onSignedIn]);

  return (
    <main className="centered">
      {error ? (
        <div className="stack">
          <p className="error" role="alert">{error}</p>
          <button onClick={() => navigate("/login", true)}>Get a new link</button>
        </div>
      ) : (
        <p>Signing you in…</p>
      )}
    </main>
  );
}
