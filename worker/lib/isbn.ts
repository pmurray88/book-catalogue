/** Returns a valid ISBN-13 for an ISBN-10 or ISBN-13 input, or null. */
export function toIsbn13(raw: string): string | null {
  const s = raw.replace(/[^0-9Xx]/g, "").toUpperCase();
  if (s.length === 13 && /^\d{13}$/.test(s)) {
    const sum = [...s.slice(0, 12)].reduce((a, d, i) => a + Number(d) * (i % 2 ? 3 : 1), 0);
    return (10 - (sum % 10)) % 10 === Number(s[12]) ? s : null;
  }
  if (s.length === 10 && /^\d{9}[\dX]$/.test(s)) {
    const sum = [...s].reduce((a, c, i) => a + (c === "X" ? 10 : Number(c)) * (10 - i), 0);
    if (sum % 11 !== 0) return null;
    const core = "978" + s.slice(0, 9);
    const check = (10 - ([...core].reduce((a, d, i) => a + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10;
    return core + check;
  }
  return null;
}

export function toIsbn10(isbn13: string): string | null {
  if (!isbn13.startsWith("978")) return null;
  const core = isbn13.slice(3, 12);
  const sum = [...core].reduce((a, d, i) => a + Number(d) * (10 - i), 0);
  const check = (11 - (sum % 11)) % 11;
  return core + (check === 10 ? "X" : String(check));
}

export interface BookLookup {
  isbn13: string;
  isbn10: string | null;
  title: string;
  authors: string[];
  publisher: string | null;
  year: number | null;
  coverUrl: string | null;
  source: "openlibrary" | "googlebooks";
}

const yearOf = (s?: string) => {
  const m = s?.match(/\d{4}/);
  return m ? Number(m[0]) : null;
};

async function openLibrary(isbn13: string): Promise<BookLookup | null> {
  const res = await fetch(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn13}&format=json&jscmd=data`, {
    headers: { "User-Agent": "BookCatalogue/0.1 (family book catalogue)" },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as Record<string, any>;
  const b = data[`ISBN:${isbn13}`];
  if (!b?.title) return null;
  return {
    isbn13,
    isbn10: toIsbn10(isbn13),
    title: b.subtitle ? `${b.title}: ${b.subtitle}` : b.title,
    authors: (b.authors ?? []).map((a: { name: string }) => a.name),
    publisher: b.publishers?.[0]?.name ?? null,
    year: yearOf(b.publish_date),
    coverUrl: b.cover?.large ?? b.cover?.medium ?? null,
    source: "openlibrary",
  };
}

async function googleBooks(isbn13: string, key?: string): Promise<BookLookup | null> {
  const url = new URL("https://www.googleapis.com/books/v1/volumes");
  url.searchParams.set("q", `isbn:${isbn13}`);
  if (key) url.searchParams.set("key", key);
  const res = await fetch(url);
  if (!res.ok) {
    // Without an API key Google shares one daily quota across all callers, so 429s are common.
    console.warn(`Google Books lookup failed for ${isbn13}: ${res.status}${key ? "" : " (no API key set)"}`);
    return null;
  }
  const data = (await res.json()) as { items?: { volumeInfo: any }[] };
  const v = data.items?.[0]?.volumeInfo;
  if (!v?.title) return null;
  const img = v.imageLinks?.thumbnail ?? v.imageLinks?.smallThumbnail;
  return {
    isbn13,
    isbn10: toIsbn10(isbn13),
    title: v.subtitle ? `${v.title}: ${v.subtitle}` : v.title,
    authors: v.authors ?? [],
    publisher: v.publisher ?? null,
    year: yearOf(v.publishedDate),
    coverUrl: img ? img.replace("http://", "https://").replace("&edge=curl", "") : null,
    source: "googlebooks",
  };
}

/** Open Library first, Google Books as fallback; fills gaps (e.g. a missing cover) from the other source. */
export async function lookupIsbn(isbn13: string, googleKey?: string): Promise<BookLookup | null> {
  const ol = await openLibrary(isbn13).catch(() => null);
  if (ol?.coverUrl) return ol;
  const gb = await googleBooks(isbn13, googleKey).catch(() => null);
  if (!ol) return gb;
  if (!gb) return ol;
  return { ...ol, coverUrl: gb.coverUrl, publisher: ol.publisher ?? gb.publisher, year: ol.year ?? gb.year };
}
