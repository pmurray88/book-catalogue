import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type Catalogue, type Features, type User } from "./api";
import { navigate, useLocation } from "./router";
import { LoginView, VerifyView } from "./views/Login";
import CatalogueView from "./views/CatalogueView";
import AddView from "./views/AddView";
import BookView from "./views/BookView";
import SharingView from "./views/SharingView";
import AdminAccessView from "./views/AdminAccessView";

type Auth = { status: "loading" } | { status: "out" } | { status: "offline" } | { status: "in"; user: User; features: Features; admin: { pendingRequests: number } | null };

export default function App() {
  const { path, search } = useLocation();
  const [auth, setAuth] = useState<Auth>({ status: "loading" });
  const [catalogues, setCatalogues] = useState<Catalogue[]>([]);
  const [currentId, setCurrentId] = useState(() => localStorage.getItem("catalogue"));

  const loadMe = useCallback(() => {
    api
      .me()
      .then((r) => setAuth({ status: "in", user: r.user, features: r.features, admin: r.admin }))
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) setAuth({ status: "out" });
        else if (e instanceof ApiError && e.status === 0) setAuth((a) => (a.status === "in" ? a : { status: "offline" }));
        else setAuth((a) => (a.status === "loading" ? { status: "out" } : a));
      });
  }, []);

  const loadCatalogues = useCallback(() => {
    api.catalogues().then((r) => setCatalogues(r.catalogues)).catch(() => {});
  }, []);

  useEffect(loadMe, [loadMe]);
  useEffect(() => {
    if (auth.status === "in") loadCatalogues();
  }, [auth.status, loadCatalogues]);

  if (path === "/auth/verify") return <VerifyView onSignedIn={loadMe} />;
  if (auth.status === "loading") return <main className="centered muted">Loading…</main>;
  if (auth.status === "out") return <LoginView />;
  if (auth.status === "offline") {
    return (
      <main className="centered">
        <p>You're offline, and this device hasn't saved the catalogue yet. Connect to the internet and try again.</p>
        <button onClick={() => location.reload()}>Try again</button>
      </main>
    );
  }

  const catalogue = catalogues.find((c) => c.id === currentId) ?? catalogues[0];
  if (!catalogue) return <main className="centered muted">Loading your catalogue…</main>;

  const params = new URLSearchParams(search);
  const switchTo = (id: string) => {
    localStorage.setItem("catalogue", id);
    setCurrentId(id);
    navigate("/");
  };
  const signOut = async () => {
    await api.logout().catch(() => {});
    localStorage.removeItem("catalogue");
    // Don't leave this person's books on a shared device.
    Object.keys(localStorage).filter((k) => k.startsWith("books:")).forEach((k) => localStorage.removeItem(k));
    if ("caches" in window) caches.keys().then((ks) => ks.filter((k) => !k.startsWith("bc-covers")).forEach((k) => caches.delete(k)));
    setAuth({ status: "out" });
    navigate("/", true);
  };

  if (path === "/add") {
    return <AddView catalogue={catalogue} list={params.get("list") === "wishlist" ? "wishlist" : "owned"} onChanged={loadCatalogues} />;
  }
  if (path === "/admin/access" && auth.admin) return <AdminAccessView onChanged={loadMe} />;
  if (path === "/sharing") return <SharingView catalogue={catalogue} onChanged={loadCatalogues} />;
  const bookMatch = path.match(/^\/book\/([\w-]+)$/);
  if (bookMatch) return <BookView catalogue={catalogue} bookId={bookMatch[1]} coverUploads={auth.features.coverUploads} onChanged={loadCatalogues} />;

  const tab = params.get("tab");
  return (
    <main className="page">
      <header className="app-header">
        {catalogues.length > 1 ? (
          <select className="catalogue-switch" aria-label="Catalogue" value={catalogue.id} onChange={(e) => switchTo(e.target.value)}>
            {catalogues.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.role !== "owner" ? ` (shared, ${c.role})` : ""}
              </option>
            ))}
          </select>
        ) : (
          <h1>{catalogue.name}</h1>
        )}
        <details className="menu">
          <summary aria-label="Account menu">☰</summary>
          <div className="menu-panel">
            <p className="muted">{auth.user.email}</p>
            {auth.admin && (
              <button className="secondary" onClick={() => navigate("/admin/access")}>
                Access{auth.admin.pendingRequests ? ` (${auth.admin.pendingRequests} waiting)` : ""}
              </button>
            )}
            <button className="secondary" onClick={() => navigate("/sharing")}>
              {catalogue.role === "owner" ? "Share this catalogue" : "Who can see this"}
            </button>
            <button className="secondary" onClick={signOut}>
              Sign out
            </button>
          </div>
        </details>
      </header>
      {auth.admin && auth.admin.pendingRequests > 0 && (
        <button className="notice notice-button" onClick={() => navigate("/admin/access")}>
          {auth.admin.pendingRequests === 1 ? "1 person is" : `${auth.admin.pendingRequests} people are`} waiting for access. Review ›
        </button>
      )}
      {catalogue.role === "viewer" && <p className="notice">You can view this catalogue. Only the owner and editors can change it.</p>}
      <CatalogueView catalogue={catalogue} tab={tab === "wishlist" || tab === "removed" ? tab : "owned"} />
    </main>
  );
}
