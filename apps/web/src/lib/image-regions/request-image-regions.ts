/*
  The editor's side of image analysis: ask /api/image-regions to analyse
  images that have no safe zone yet. Each address is asked for once per
  page load; the route and Convex decide whether it really needs a model
  call. Fire and forget: a failure leaves the image unanalysed, which is
  how every image behaved before safe zones.
*/

export const IMAGE_REGIONS_ENDPOINT = "/api/image-regions";
/*
  The route analyses at most four per request, so larger batches go as
  several requests.
*/
const URLS_PER_REQUEST = 4;
const MAX_URLS_PER_CALL = 24;

const requested = new Set<string>();

export function resetRequestedImageRegions(): void {
  requested.clear();
}

export function requestImageRegions(
  urls: readonly string[],
  { fetchImpl = typeof fetch === "undefined" ? undefined : fetch }: { fetchImpl?: typeof fetch } = {},
): string[] {
  const pending = [...new Set(urls)].filter((url) => /^https:\/\//.test(url) && !requested.has(url)).slice(0, MAX_URLS_PER_CALL);
  if (pending.length === 0 || fetchImpl === undefined) return [];
  for (const url of pending) requested.add(url);
  for (let start = 0; start < pending.length; start += URLS_PER_REQUEST) {
    void fetchImpl(IMAGE_REGIONS_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls: pending.slice(start, start + URLS_PER_REQUEST) }),
      keepalive: true,
    }).catch(() => undefined);
  }
  return pending;
}
