// Thin client for the versioned JSON API. The web app uses only these endpoints,
// so a native client can do everything the web app can.

export type Role = "owner" | "editor" | "viewer";
export type ListKind = "owned" | "wishlist";

export interface User { id: string; email: string; name: string | null }
export interface Features { coverUploads: boolean }
export interface Catalogue { id: string; name: string; role: Role; book_count: number; wishlist_count: number }
export interface Book {
  id: string;
  catalogueId: string;
  list: ListKind;
  isbn13: string | null;
  isbn10: string | null;
  title: string;
  authors: string[];
  publisher: string | null;
  year: number | null;
  coverUrl: string | null;
  coverThumbUrl: string | null;
  shopUrl: string | null;
  notes: string | null;
  removed: { at: number; reason: string; note: string | null } | null;
  addedBy: string;
  addedAt: number;
  updatedBy: string | null;
  updatedAt: number | null;
}
export interface Lookup {
  isbn13: string;
  isbn10: string | null;
  title: string;
  authors: string[];
  publisher: string | null;
  year: number | null;
  coverUrl: string | null;
  source: string;
}
export interface BookInput {
  list?: ListKind;
  isbn?: string | null;
  title?: string;
  authors?: string[];
  publisher?: string | null;
  year?: number | null;
  coverUrl?: string | null;
  shopUrl?: string | null;
  notes?: string | null;
}

export interface Member { userId: string; email: string; role: Role; joinedAt: number; isYou: boolean }
export interface Invite { id: string; email: string; role: Role; createdAt: number }

export interface AccessRequest {
  email: string;
  status: "pending" | "approved" | "declined";
  source: "request" | "invite";
  requestedAt: number;
  lastRequestedAt: number;
  requestCount: number;
  decidedAt: number | null;
}

export interface SearchResult {
  isbn13: string | null;
  title: string;
  authors: string[];
  publisher: string | null;
  year: number | null;
  coverUrl: string | null;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "You're offline. Connect to the internet and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? "Something went wrong");
  return data as T;
}

const json = (body: unknown) => JSON.stringify(body);
const books = (cid: string) => `/catalogues/${cid}/books`;

export const api = {
  requestLink: (email: string) => call<{ ok: true; devLink?: string }>("/auth/request", { method: "POST", body: json({ email }) }),
  verify: (token: string) => call<{ user: User }>("/auth/verify", { method: "POST", body: json({ token }) }),
  logout: () => call("/auth/logout", { method: "POST" }),
  me: () => call<{ user: User; features: Features; admin: { pendingRequests: number } | null }>("/me"),

  catalogues: () => call<{ catalogues: Catalogue[] }>("/catalogues"),
  createCatalogue: (name: string) => call<{ catalogue: Catalogue }>("/catalogues", { method: "POST", body: json({ name }) }),
  renameCatalogue: (cid: string, name: string) => call("/catalogues/" + cid, { method: "PATCH", body: json({ name }) }),

  search: (q: string) => call<{ results: SearchResult[] }>(`/search?q=${encodeURIComponent(q)}`),
  lookup: (isbn: string) => call<{ book: Lookup }>(`/lookup/${encodeURIComponent(isbn)}`),

  listBooks: (cid: string, opts: { list?: ListKind; removed?: boolean; q?: string; sort?: string }) => {
    const p = new URLSearchParams();
    if (opts.list) p.set("list", opts.list);
    if (opts.removed) p.set("removed", "1");
    if (opts.q) p.set("q", opts.q);
    if (opts.sort) p.set("sort", opts.sort);
    return call<{ books: Book[] }>(`${books(cid)}?${p}`);
  },
  checkDuplicate: (cid: string, isbn: string) =>
    call<{ duplicate: { id: string; list: ListKind; title: string } | null }>(`${books(cid)}/check?isbn=${encodeURIComponent(isbn)}`),
  getBook: (cid: string, bid: string) => call<{ book: Book }>(`${books(cid)}/${bid}`),
  addBook: (cid: string, input: BookInput) => call<{ book: Book }>(books(cid), { method: "POST", body: json(input) }),
  updateBook: (cid: string, bid: string, input: BookInput) => call<{ book: Book }>(`${books(cid)}/${bid}`, { method: "PATCH", body: json(input) }),
  uploadCover: (cid: string, bid: string, file: File) => {
    const form = new FormData();
    form.append("cover", file);
    return call<{ book: Book }>(`${books(cid)}/${bid}/cover`, { method: "PUT", body: form });
  },
  bought: (cid: string, bid: string) => call<{ book: Book }>(`${books(cid)}/${bid}/bought`, { method: "POST" }),
  removeBook: (cid: string, bid: string, reason: string, note: string) =>
    call(`${books(cid)}/${bid}/remove`, { method: "POST", body: json({ reason, note }) }),
  restoreBook: (cid: string, bid: string) => call<{ book: Book }>(`${books(cid)}/${bid}/restore`, { method: "POST" }),
  members: (cid: string) => call<{ members: Member[]; invites: Invite[]; yourRole: Role }>(`/catalogues/${cid}/members`),
  invite: (cid: string, email: string, role: "editor" | "viewer") =>
    call<{ added: boolean; emailSent: boolean }>(`/catalogues/${cid}/members/invites`, { method: "POST", body: json({ email, role }) }),
  cancelInvite: (cid: string, id: string) => call(`/catalogues/${cid}/members/invites/${id}`, { method: "DELETE" }),
  setRole: (cid: string, userId: string, role: Role) => call(`/catalogues/${cid}/members/${userId}`, { method: "PATCH", body: json({ role }) }),
  removeMember: (cid: string, userId: string) => call(`/catalogues/${cid}/members/${userId}`, { method: "DELETE" }),
  accessRequests: () => call<{ requests: AccessRequest[] }>("/admin/access"),
  approveAccess: (email: string) => call<{ ok: true; emailSent: boolean }>(`/admin/access/${encodeURIComponent(email)}/approve`, { method: "POST" }),
  declineAccess: (email: string) => call(`/admin/access/${encodeURIComponent(email)}/decline`, { method: "POST" }),
  inviteToApp: (email: string) => call<{ ok: true; emailSent: boolean }>("/admin/invite", { method: "POST", body: json({ email }) }),
  deleteWishlistItem: (cid: string, bid: string) => call(`${books(cid)}/${bid}`, { method: "DELETE" }),
};

/** Routes a lookup result's remote cover through the app's cache. */
export const proxiedCover = (url: string | null) => (url ? `/api/v1/cover-proxy?u=${encodeURIComponent(url)}` : null);

/** Amazon UK search for a book: by ISBN when known (most precise), otherwise title and author. */
export const amazonSearchUrl = (b: { isbn13: string | null; isbn10?: string | null; title: string; authors: string[] }) => {
  // ISBN finds the exact book reliably; title lookups can be messy (Open Library sometimes
  // returns junk subtitles), so title + author is only used when there's no ISBN.
  const main = b.title.split(/[:;(\[]| - /)[0].trim();
  const q = b.isbn10 || b.isbn13 || [main, b.authors[0]].filter(Boolean).join(" ").trim();
  return `https://www.amazon.co.uk/s?k=${encodeURIComponent(q)}&i=stripbooks`;
};

export const canEdit = (role?: Role) => role === "owner" || role === "editor";
