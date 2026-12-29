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

export interface SearchResult {
  isbn13: string | null;
  title: string;
  authors: string[];
  publisher: string | null;
  year: number | null;
  coverUrl: string | null;
}

/** First valid ISBN-13 in a list (preferring 978/979 13-digit ones), converting ISBN-10s if needed. */
function pickIsbn(isbns: string[] | undefined): string | null {
  for (const i of isbns ?? []) if (i.length === 13 && toIsbn13(i)) return i;
  for (const i of isbns ?? []) {
    const c = toIsbn13(i);
    if (c) return c;
  }
  return null;
}

/**
 * Title/author search: one Open Library search.json call (their recommended search API),
 * with Google Books as fallback when Open Library finds nothing.
 */
export async function searchBooks(q: string, googleKey?: string): Promise<SearchResult[]> {
  const ol = new URL("https://openlibrary.org/search.json");
  ol.searchParams.set("q", q);
  ol.searchParams.set("fields", "title,subtitle,author_name,cover_i,isbn,first_publish_year,publisher");
  ol.searchParams.set("limit", "12");
  ol.searchParams.set("lang", "en");
  try {
    const res = await fetch(ol, { headers: { "User-Agent": "BookCatalogue/0.1 (family book catalogue)" } });
    if (res.ok) {
      const data = (await res.json()) as { docs?: any[] };
      const results = (data.docs ?? []).filter((d) => d.title).map((d) => ({
        isbn13: pickIsbn(d.isbn),
        title: d.subtitle ? `${d.title}: ${d.subtitle}` : d.title,
        authors: d.author_name ?? [],
        publisher: d.publisher?.[0] ?? null,
        year: d.first_publish_year ?? null,
        coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : null,
      }));
      if (results.length) return results;
    }
  } catch {
    // fall through to Google
  }
  const gb = new URL("https://www.googleapis.com/books/v1/volumes");
  gb.searchParams.set("q", q);
  gb.searchParams.set("maxResults", "12");
  gb.searchParams.set("printType", "books");
  if (googleKey) gb.searchParams.set("key", googleKey);
  const res = await fetch(gb).catch(() => null);
  if (!res?.ok) return [];
  const data = (await res.json()) as { items?: { volumeInfo: any }[] };
  return (data.items ?? []).map(({ volumeInfo: v }) => {
    const img = v.imageLinks?.thumbnail ?? v.imageLinks?.smallThumbnail;
    return {
      isbn13: pickIsbn((v.industryIdentifiers ?? []).map((x: { identifier: string }) => x.identifier)),
      title: v.subtitle ? `${v.title}: ${v.subtitle}` : v.title,
      authors: v.authors ?? [],
      publisher: v.publisher ?? null,
      year: yearOf(v.publishedDate),
      coverUrl: img ? img.replace("http://", "https://").replace("&edge=curl", "") : null,
    };
  });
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
