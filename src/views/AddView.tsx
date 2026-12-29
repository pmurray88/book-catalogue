import { lazy, Suspense, useState, type FormEvent } from "react";
import { api, ApiError, proxiedCover, type Catalogue, type ListKind, type Lookup, type SearchResult } from "../api";
import { navigate } from "../router";
import BookForm, { emptyForm, toInput, type BookFormValues } from "../components/BookForm";
import Cover from "../components/Cover";

const Scanner = lazy(() => import("../components/Scanner"));

type Step =
  | { kind: "scan" }
  | { kind: "looking"; isbn: string }
  | { kind: "searching"; q: string }
  | { kind: "results"; q: string; results: SearchResult[] }
  | { kind: "review"; values: BookFormValues; coverUrl: string | null; found: boolean; duplicate: string | null };

export default function AddView({ catalogue, list, onChanged }: { catalogue: Catalogue; list: ListKind; onChanged: () => void }) {
  const [step, setStep] = useState<Step>({ kind: "scan" });
  const [isbn, setIsbn] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const back = list === "wishlist" ? "/?tab=wishlist" : "/";

  const lookup = async (code: string) => {
    setError(null);
    setAdded(null);
    setStep({ kind: "looking", isbn: code });
    const dup = await api.checkDuplicate(catalogue.id, code).catch(() => ({ duplicate: null }));
    const duplicate = dup.duplicate
      ? `“${dup.duplicate.title}” is already ${dup.duplicate.list === "wishlist" ? "on the wishlist" : "in the catalogue"}.`
      : null;
    try {
      const { book } = await api.lookup(code);
      setStep({ kind: "review", values: fromLookup(book), coverUrl: book.coverUrl, found: true, duplicate });
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) {
        setError(e.message);
        setStep({ kind: "scan" });
        return;
      }
      setStep({ kind: "review", values: { ...emptyForm, isbn: code }, coverUrl: null, found: false, duplicate });
    }
  };

  // Searches run on submit, not per keystroke, to stay well within Open Library's rate limit.
  const runSearch = async (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (q.length < 2) return;
    setError(null);
    setAdded(null);
    setStep({ kind: "searching", q });
    try {
      const { results } = await api.search(q);
      setStep({ kind: "results", q, results });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Search failed");
      setStep({ kind: "scan" });
    }
  };

  const pick = async (r: SearchResult) => {
    const dup = r.isbn13 ? await api.checkDuplicate(catalogue.id, r.isbn13).catch(() => ({ duplicate: null })) : { duplicate: null };
    const duplicate = dup.duplicate
      ? `“${dup.duplicate.title}” is already ${dup.duplicate.list === "wishlist" ? "on the wishlist" : "in the catalogue"}.`
      : null;
    setStep({
      kind: "review",
      values: { ...emptyForm, isbn: r.isbn13 ?? "", title: r.title, authors: r.authors.join(", "), publisher: r.publisher ?? "", year: r.year ? String(r.year) : "" },
      coverUrl: r.coverUrl,
      found: true,
      duplicate,
    });
  };

  const submitIsbn = (e: FormEvent) => {
    e.preventDefault();
    if (isbn.trim()) lookup(isbn.trim());
  };

  const save = async (values: BookFormValues, coverUrl: string | null) => {
    setBusy(true);
    setError(null);
    try {
      const { book } = await api.addBook(catalogue.id, { ...toInput(values), coverUrl, list });
      onChanged();
      setAdded(book.title);
      setIsbn("");
      setStep({ kind: "scan" });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the book");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page">
      <header className="page-header">
        <button className="link" onClick={() => navigate(back)}>
          ‹ Done
        </button>
        <h1>{list === "wishlist" ? "Add to wishlist" : "Add a book"}</h1>
      </header>

      {added && (
        <p className="success" role="status">
          Added “{added}”. Add the next one, or tap Done.
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {step.kind === "scan" && (
        <div className="stack">
          {list === "wishlist" && <SearchForm query={query} setQuery={setQuery} onSubmit={runSearch} />}
          <Suspense fallback={<div className="scanner" />}>
            <Scanner onScan={lookup} />
          </Suspense>
          <form className="row" onSubmit={submitIsbn}>
            <input
              className="grow"
              inputMode="numeric"
              placeholder="Or type the ISBN"
              aria-label="ISBN"
              value={isbn}
              onChange={(e) => setIsbn(e.target.value)}
            />
            <button type="submit">Look up</button>
          </form>
          {list === "owned" && <SearchForm query={query} setQuery={setQuery} onSubmit={runSearch} />}
          <button className="secondary" onClick={() => setStep({ kind: "review", values: emptyForm, coverUrl: null, found: false, duplicate: null })}>
            Enter details by hand
          </button>
        </div>
      )}

      {step.kind === "looking" && <p className="muted">Looking up {step.isbn}…</p>}
      {step.kind === "searching" && <p className="muted">Searching for “{step.q}”…</p>}
      {step.kind === "results" && (
        <div className="stack">
          <p className="muted">
            {step.results.length ? `Results for “${step.q}”. Tap the right book.` : `Nothing found for “${step.q}”. Try other words, or enter it by hand.`}
          </p>
          <ul className="book-list">
            {step.results.map((r, i) => (
              <li key={`${r.isbn13 ?? r.title}-${i}`}>
                <button className="result" onClick={() => pick(r)}>
                  <Cover url={proxiedCover(r.coverUrl?.replace(/-L\.jpg$/, "-M.jpg") ?? null)} title={r.title} size="sm" />
                  <span className="book-meta">
                    <strong>{r.title}</strong>
                    <span>{r.authors.join(", ") || "Unknown author"}</span>
                    {r.year && <span>{r.year}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="row">
            <button className="secondary grow" onClick={() => setStep({ kind: "scan" })}>
              Search again
            </button>
            <button className="secondary grow" onClick={() => setStep({ kind: "review", values: { ...emptyForm, title: step.q }, coverUrl: null, found: false, duplicate: null })}>
              Enter by hand
            </button>
          </div>
        </div>
      )}

      {step.kind === "review" && (
        <div className="stack">
          {step.duplicate && (
            <p className="warning" role="alert">
              {step.duplicate} You can still add another copy.
            </p>
          )}
          {!step.found && step.values.isbn && <p className="notice">We couldn't find that ISBN. Fill in the details below.</p>}
          {step.found && (
            <div className="preview">
              <Cover url={proxiedCover(step.coverUrl)} title={step.values.title} size="md" />
              <p className="muted">Check the details, then save.</p>
            </div>
          )}
          <BookForm
            key={step.values.isbn + step.values.title}
            initial={step.values}
            list={list}
            busy={busy}
            submitLabel={list === "wishlist" ? "Add to wishlist" : "Add to catalogue"}
            onSubmit={(v) => save(v, step.coverUrl)}
            onCancel={() => setStep({ kind: "scan" })}
          />
        </div>
      )}
    </main>
  );
}

function fromLookup(b: Lookup): BookFormValues {
  return {
    ...emptyForm,
    isbn: b.isbn13,
    title: b.title,
    authors: b.authors.join(", "),
    publisher: b.publisher ?? "",
    year: b.year ? String(b.year) : "",
  };
}

function SearchForm({ query, setQuery, onSubmit }: { query: string; setQuery: (q: string) => void; onSubmit: (e: FormEvent) => void }) {
  return (
    <form className="row" onSubmit={onSubmit} role="search">
      <input
        className="grow"
        type="search"
        enterKeyHint="search"
        placeholder="Search by title or author"
        aria-label="Search by title or author"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <button type="submit">Search</button>
    </form>
  );
}
