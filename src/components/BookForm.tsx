import { useState, type FormEvent } from "react";
import type { BookInput, ListKind } from "../api";

export interface BookFormValues {
  isbn: string;
  title: string;
  authors: string;
  publisher: string;
  year: string;
  shopUrl: string;
  notes: string;
}

export const emptyForm: BookFormValues = { isbn: "", title: "", authors: "", publisher: "", year: "", shopUrl: "", notes: "" };

export function toInput(v: BookFormValues): BookInput {
  return {
    isbn: v.isbn.trim() || null,
    title: v.title.trim(),
    authors: v.authors.split(",").map((a) => a.trim()).filter(Boolean),
    publisher: v.publisher.trim() || null,
    year: v.year.trim() ? Number(v.year) : null,
    shopUrl: v.shopUrl.trim() || null,
    notes: v.notes.trim() || null,
  };
}

export default function BookForm({
  initial,
  list,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial: BookFormValues;
  list: ListKind;
  submitLabel: string;
  busy?: boolean;
  onSubmit: (v: BookFormValues) => void;
  onCancel?: () => void;
}) {
  const [v, setV] = useState(initial);
  const field = (k: keyof BookFormValues) => ({
    value: v[k],
    onChange: (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(v);
  };
  return (
    <form className="stack" onSubmit={submit}>
      <label>
        Title
        <input required {...field("title")} />
      </label>
      <label>
        Author(s)
        <input {...field("authors")} placeholder="Separate with commas" />
      </label>
      <div className="row">
        <label className="grow">
          Publisher
          <input {...field("publisher")} />
        </label>
        <label className="year">
          Year
          <input inputMode="numeric" pattern="\d{4}" {...field("year")} />
        </label>
      </div>
      <label>
        ISBN
        <input inputMode="numeric" {...field("isbn")} />
      </label>
      {list === "wishlist" && (
        <label>
          Shop link (optional)
          <input type="url" inputMode="url" placeholder="https://www.amazon.co.uk/…" {...field("shopUrl")} />
        </label>
      )}
      <label>
        Notes
        <textarea rows={2} {...field("notes")} />
      </label>
      <div className="row">
        {onCancel && (
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="grow" disabled={busy}>
          {busy ? "Saving…" : submitLabel}
        </button>
      </div>
    </form>
  );
}
