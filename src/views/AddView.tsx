import { lazy, Suspense, useState, type FormEvent } from "react";
import { api, ApiError, proxiedCover, type Catalogue, type ListKind, type Lookup } from "../api";
import { navigate } from "../router";
import BookForm, { emptyForm, toInput, type BookFormValues } from "../components/BookForm";
import Cover from "../components/Cover";

const Scanner = lazy(() => import("../components/Scanner"));

type Step =
  | { kind: "scan" }
  | { kind: "looking"; isbn: string }
  | { kind: "review"; values: BookFormValues; coverUrl: string | null; found: boolean; duplicate: string | null };

export default function AddView({ catalogue, list, onChanged }: { catalogue: Catalogue; list: ListKind; onChanged: () => void }) {
  const [step, setStep] = useState<Step>({ kind: "scan" });
  const [isbn, setIsbn] = useState("");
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
          Added “{added}”. Scan the next one, or tap Done.
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {step.kind === "scan" && (
        <div className="stack">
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
          <button className="secondary" onClick={() => setStep({ kind: "review", values: emptyForm, coverUrl: null, found: false, duplicate: null })}>
            Enter details by hand
          </button>
        </div>
      )}

      {step.kind === "looking" && <p className="muted">Looking up {step.isbn}…</p>}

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
