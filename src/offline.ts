import type { Book } from "./api";

// The last full copy of each list is kept on the device, so browsing, search and
// sorting still work with no connection. The server does the real search when online.

const key = (cid: string, tab: string) => `books:${cid}:${tab}`;

export function saveList(cid: string, tab: string, books: Book[]) {
  try {
    localStorage.setItem(key(cid, tab), JSON.stringify(books));
  } catch {
    // Storage full or unavailable: offline search just won't have this list.
  }
}

export function loadList(cid: string, tab: string): Book[] | null {
  try {
    const raw = localStorage.getItem(key(cid, tab));
    return raw ? (JSON.parse(raw) as Book[]) : null;
  } catch {
    return null;
  }
}

const norm = (s: string) => s.toLocaleLowerCase("en-GB").normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Mirrors the server: title or author contains the text, or the ISBN matches. */
export function searchAndSort(books: Book[], q: string, sort: string): Book[] {
  const needle = norm(q.trim());
  const digits = q.replace(/[^0-9Xx]/g, "").toUpperCase();
  const found = needle
    ? books.filter(
        (b) =>
          norm(b.title).includes(needle) ||
          b.authors.some((a) => norm(a).includes(needle)) ||
          (digits.length >= 10 && (b.isbn13 === digits || b.isbn10 === digits)),
      )
    : [...books];
  const byText = (a: string, b: string) => a.localeCompare(b, "en-GB", { sensitivity: "base" });
  if (sort === "title") found.sort((a, b) => byText(a.title, b.title));
  else if (sort === "author") found.sort((a, b) => byText(a.authors[0] ?? "", b.authors[0] ?? "") || byText(a.title, b.title));
  else found.sort((a, b) => (b.removed?.at ?? b.addedAt) - (a.removed?.at ?? a.addedAt));
  return found;
}
