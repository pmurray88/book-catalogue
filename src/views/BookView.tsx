import { useEffect, useState } from "react";
import { amazonSearchUrl, api, ApiError, canEdit, type Book, type Catalogue } from "../api";
import { navigate } from "../router";
import BookForm, { toInput, type BookFormValues } from "../components/BookForm";
import Cover from "../components/Cover";

const REASONS = [
  { value: "sold", label: "Sold" },
  { value: "donated", label: "Donated" },
  { value: "lost", label: "Lost" },
  { value: "other", label: "Other" },
];

const fmt = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export default function BookView({
  catalogue,
  bookId,
  coverUploads,
  onChanged,
}: {
  catalogue: Catalogue;
  bookId: string;
  coverUploads: boolean;
  onChanged: () => void;
}) {
  const [book, setBook] = useState<Book | null>(null);
  const [mode, setMode] = useState<"view" | "edit" | "remove">("view");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("donated");
  const [note, setNote] = useState("");
  const editable = canEdit(catalogue.role);

  useEffect(() => {
    api.getBook(catalogue.id, bookId).then((r) => setBook(r.book)).catch((e) => setError(e.message));
  }, [catalogue.id, bookId]);

  const backPath = book?.removed ? "/?tab=removed" : book?.list === "wishlist" ? "/?tab=wishlist" : "/";

  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onChanged();
      after?.();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  if (!book) {
    return (
      <main className="page">
        {error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>}
      </main>
    );
  }

  const formValues: BookFormValues = {
    isbn: book.isbn13 ?? "",
    title: book.title,
    authors: book.authors.join(", "),
    publisher: book.publisher ?? "",
    year: book.year ? String(book.year) : "",
    shopUrl: book.shopUrl ?? "",
    notes: book.notes ?? "",
  };

  return (
    <main className="page">
      <header className="page-header">
        <button className="link" onClick={() => navigate(backPath)}>
          ‹ Back
        </button>
      </header>
      {error && <p className="error" role="alert">{error}</p>}

      {mode === "edit" ? (
        <BookForm
          initial={formValues}
          list={book.list}
          busy={busy}
          submitLabel="Save changes"
          onCancel={() => setMode("view")}
          onSubmit={(v) => run(async () => setBook((await api.updateBook(catalogue.id, book.id, toInput(v))).book), () => setMode("view"))}
        />
      ) : (
        <article className="detail">
          <Cover url={book.coverUrl} title={book.title} size="lg" />
          <h1>{book.title}</h1>
          <p className="authors">{book.authors.join(", ") || "Unknown author"}</p>
          <dl>
            {book.publisher && (
              <>
                <dt>Publisher</dt>
                <dd>{book.publisher}</dd>
              </>
            )}
            {book.year && (
              <>
                <dt>Year</dt>
                <dd>{book.year}</dd>
              </>
            )}
            {book.isbn13 && (
              <>
                <dt>ISBN</dt>
                <dd>{book.isbn13}</dd>
              </>
            )}
            {book.notes && (
              <>
                <dt>Notes</dt>
                <dd>{book.notes}</dd>
              </>
            )}
            <dt>Added</dt>
            <dd>
              {fmt(book.addedAt)} by {book.addedBy}
            </dd>
            {book.updatedAt && (
              <>
                <dt>Last changed</dt>
                <dd>
                  {fmt(book.updatedAt)} by {book.updatedBy}
                </dd>
              </>
            )}
            {book.removed && (
              <>
                <dt>Removed</dt>
                <dd>
                  {REASONS.find((r) => r.value === book.removed!.reason)?.label} on {fmt(book.removed.at)}
                  {book.removed.note && ` (${book.removed.note})`}
                </dd>
              </>
            )}
          </dl>

          {book.shopUrl ? (
            <a className="button secondary" href={book.shopUrl} target="_blank" rel="noopener noreferrer">
              Open shop link ↗
            </a>
          ) : (
            book.list === "wishlist" &&
            !book.removed && (
              <a className="button secondary" href={amazonSearchUrl(book)} target="_blank" rel="noopener noreferrer">
                Find on Amazon ↗
              </a>
            )
          )}

          {editable && mode === "view" && (
            <div className="stack actions">
              {book.removed ? (
                <button disabled={busy} onClick={() => run(async () => setBook((await api.restoreBook(catalogue.id, book.id)).book))}>
                  Restore to catalogue
                </button>
              ) : (
                <>
                  {book.list === "wishlist" && (
                    <button disabled={busy} onClick={() => run(async () => setBook((await api.bought(catalogue.id, book.id)).book))}>
                      Bought it: move to catalogue
                    </button>
                  )}
                  <button className="secondary" onClick={() => setMode("edit")}>
                    Edit details
                  </button>
                  {coverUploads && (
                  <label className="button secondary file-button">
                    {book.coverUrl ? "Replace cover photo" : "Add cover photo"}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) run(async () => setBook((await api.uploadCover(catalogue.id, book.id, file)).book));
                      }}
                    />
                  </label>
                  )}
                  {book.list === "wishlist" ? (
                    <button
                      className="danger"
                      disabled={busy}
                      onClick={() =>
                        confirm("Remove this book from the wishlist?") &&
                        run(() => api.deleteWishlistItem(catalogue.id, book.id), () => navigate("/?tab=wishlist"))
                      }
                    >
                      Remove from wishlist
                    </button>
                  ) : (
                    <button className="danger" onClick={() => setMode("remove")}>
                      Remove from catalogue
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {mode === "remove" && (
            <form
              className="stack actions"
              onSubmit={(e) => {
                e.preventDefault();
                run(() => api.removeBook(catalogue.id, book.id, reason, note), () => navigate("/"));
              }}
            >
              <fieldset>
                <legend>Why is it leaving?</legend>
                <div className="chips">
                  {REASONS.map((r) => (
                    <label key={r.value} className={`chip ${reason === r.value ? "selected" : ""}`}>
                      <input type="radio" name="reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} />
                      {r.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label>
                Note (optional)
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Given to the school fair" />
              </label>
              <p className="muted">You can restore it later from the Removed list.</p>
              <div className="row">
                <button type="button" className="secondary" onClick={() => setMode("view")}>
                  Cancel
                </button>
                <button type="submit" className="danger grow" disabled={busy}>
                  Remove
                </button>
              </div>
            </form>
          )}
        </article>
      )}
    </main>
  );
}
