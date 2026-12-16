const MAX_BYTES = 5 * 1024 * 1024;

/** Copies a remote cover image into R2 so covers load fast and never break. Returns the key or null. */
export async function storeCoverFromUrl(bucket: R2Bucket, bookId: string, url: string): Promise<string | null> {
  if (!/^https:\/\/(covers\.openlibrary\.org|books\.google\.com|books\.googleusercontent\.com)\//.test(url)) return null;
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
