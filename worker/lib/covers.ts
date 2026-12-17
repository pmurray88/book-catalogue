const MAX_BYTES = 5 * 1024 * 1024;

/** Copies a remote cover image into R2 so covers load fast and never break. Returns the key or null. */
/** Same-origin URL for a remote cover, served via the cache proxy in index.ts. */
export const proxiedCover = (url: string) => `/api/v1/cover-proxy?u=${encodeURIComponent(url)}`;

/** Smaller version for list thumbnails (Open Library offers -S/-M/-L sizes). */
export const thumbOf = (url: string) => url.replace(/-L\.jpg$/, "-M.jpg");

/** Only cover links from the book data sources are accepted. */
export const isAllowedCoverUrl = (url: string) =>
  /^https:\/\/(covers\.openlibrary\.org|books\.google\.com|books\.googleusercontent\.com)\//.test(url);

export async function storeCoverFromUrl(bucket: R2Bucket, bookId: string, url: string): Promise<string | null> {
  if (!isAllowedCoverUrl(url)) return null;
  const res = await fetch(url, { redirect: "follow" });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.startsWith("image/")) return null;
  const body = await res.arrayBuffer();
  // Open Library returns a 1x1 placeholder for missing covers.
  if (body.byteLength < 1000 || body.byteLength > MAX_BYTES) return null;
  const key = `covers/${bookId}/${Date.now()}`;
  await bucket.put(key, body, { httpMetadata: { contentType: type } });
  return key;
}

export async function storeUploadedCover(bucket: R2Bucket, bookId: string, file: File): Promise<string | null> {
  if (!file.type.startsWith("image/") || file.size > MAX_BYTES) return null;
  const key = `covers/${bookId}/${Date.now()}`;
  await bucket.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
  return key;
}

/**
 * Resolves a remote cover for saving: copied into R2 when storage is enabled,
 * otherwise kept as a link. Returns the columns to store.
 */
export async function resolveCover(bucket: R2Bucket | undefined, bookId: string, url: string | null | undefined) {
  if (!url || !isAllowedCoverUrl(url)) return { cover_key: null, cover_url: null };
  if (!bucket) return { cover_key: null, cover_url: url };
  const key = await storeCoverFromUrl(bucket, bookId, url).catch(() => null);
  return { cover_key: key, cover_url: key ? null : url };
}
