import { useEffect, useRef, useState } from "react";
import { api, ApiError, canEdit, type Book, type Catalogue } from "../api";
import { loadList, saveList, searchAndSort } from "../offline";
import { navigate } from "../router";
import Cover from "../components/Cover";

type Tab = "owned" | "wishlist" | "removed";

export default function CatalogueView({ catalogue, tab }: { catalogue: Catalogue; tab: Tab }) {
  const [books, setBooks] = useState<Book[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState(() => localStorage.getItem("sort") ?? "added");

  const [offline, setOffline] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    localStorage.setItem("sort", sort);
    const t = setTimeout(() => {
      api
        .listBooks(catalogue.id, { list: tab === "removed" ? undefined : tab, removed: tab === "removed", q, sort })
        .then((r) => {
          setBooks(r.books);
          setError(null);
          setOffline(false);
          if (!q) saveList(catalogue.id, tab, r.books);
        })
        .catch((e) => {
          const saved = e instanceof ApiError && e.status === 0 ? loadList(catalogue.id, tab) : null;
          if (saved) {
            setBooks(searchAndSort(saved, q, sort));
            setError(null);
            setOffline(true);
          } else setError(e.message);
        });
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [catalogue.id, tab, q, sort]);

  const editable = canEdit(catalogue.role);
  const setTab = (t: Tab) => navigate(t === "owned" ? "/" : `/?tab=${t}`);
  // While searching, the open tab shows how many books match, e.g. "Books (3 of 120)".
  const searching = q.trim() !== "" && books !== null;
  const tabLabel = (t: Tab) => {
    const name = t === "owned" ? "Books" : t === "wishlist" ? "Wishlist" : "Removed";
    const total = t === "owned" ? catalogue.book_count : t === "wishlist" ? catalogue.wishlist_count : null;
    if (searching && t === tab) return total === null ? `${name} (${books.length})` : `${name} (${books.length} of ${total})`;
    return total === null ? name : `${name} (${total})`;
  };

  return (
    <>
      <nav className="tabs" aria-label="Lists">
        {(["owned", "wishlist", "removed"] as Tab[]).map((t) => (
          <button key={t} className={t === tab ? "active" : ""} aria-current={t === tab ? "page" : undefined} onClick={() => setTab(t)}>
            {tabLabel(t)}
          </button>
        ))}
      </nav>

      <div className="toolbar">
        <div className="search-field">
          <input ref={searchRef} type="search" placeholder="Search title, author or ISBN" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && (
            <button
              type="button"
              className="clear-search"
              aria-label="Clear search"
              onClick={() => {
                setQ("");
                searchRef.current?.focus();
              }}
            >
              ×
            </button>
          )}
        </div>
        {tab !== "removed" && (
          <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="added">Newest</option>
            <option value="title">Title</option>
            <option value="author">Author</option>
          </select>
        )}
      </div>

      {error && <p className="error" role="alert">{error}</p>}
      {offline && <p className="notice" role="status">You're offline, so this is the copy saved on this device.</p>}
      {books === null && !error && <p className="muted">Loading…</p>}
      {books?.length === 0 && (
        <p className="empty">
          {q
            ? "No books match your search."
            : tab === "owned"
              ? editable
                ? "No books yet. Tap Add book to scan your first one."
                : "No books in this catalogue yet."
              : tab === "wishlist"
                ? "The wishlist is empty."
                : "Nothing has been removed."}
        </p>
      )}

      <ul className="book-list">
        {books?.map((b) => (
          <li key={b.id}>
            <a
              href={`/book/${b.id}`}
              onClick={(e) => {
                e.preventDefault();
                navigate(`/book/${b.id}`);
              }}
            >
              <Cover url={b.coverThumbUrl} title={b.title} size="sm" />
              <div className="book-meta">
                <strong>{b.title}</strong>
                <span>{b.authors.join(", ") || "Unknown author"}</span>
                {b.removed && <span className="badge">{b.removed.reason}</span>}
              </div>
            </a>
          </li>
        ))}
      </ul>

      {editable && tab !== "removed" && (
        <button className="fab" onClick={() => navigate(tab === "wishlist" ? "/add?list=wishlist" : "/add")}>
          + {tab === "wishlist" ? "Add to wishlist" : "Add book"}
        </button>
      )}
    </>
  );
}
