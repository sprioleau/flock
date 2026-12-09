/*
  Server-side fetch of a public image by URL, shared by the routes that copy
  an outside image into Convex storage (library import, crop). The fetch has
  to happen on the server (a browser fetch is blocked by CORS), so it carries
  the basic rails: http(s) only, private and loopback hosts refused, a 10s
  deadline, an image/* allowlist (SVG excluded: it would need the brand-kit
  SVG sanitizer) and a 10 MB streaming cap.
*/

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

/*
  http(s) URLs only — anything else (data:, file:, ftp:) is refused.
*/
export function parseImportUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed : null;
}

/*
  Refuse obvious loopback/private/link-local targets (basic SSRF hygiene).
*/
export function isBlockedHostname(hostname: string): boolean {
  const lowerHostname = hostname.toLowerCase();
  if (
    lowerHostname === "localhost" ||
    lowerHostname === "0.0.0.0" ||
    lowerHostname.endsWith(".local") ||
    lowerHostname.endsWith(".internal") ||
    /*
      IPv6 literals ([::1] etc.) — no legitimate image CDN needs one.
    */
    lowerHostname.startsWith("[")
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lowerHostname);
  if (ipv4Match === null) {
    return false;
  }
  const firstOctet = Number(ipv4Match[1]);
  const secondOctet = Number(ipv4Match[2]);
  return (
    firstOctet === 0 ||
    firstOctet === 10 ||
    firstOctet === 127 ||
    (firstOctet === 169 && secondOctet === 254) ||
    (firstOctet === 172 && secondOctet >= 16 && secondOctet <= 31) ||
    (firstOctet === 192 && secondOctet === 168)
  );
}

/*
  "image/png; charset=…" → "image/png"; null when not an importable image.
*/
export function normalizeImageContentType(contentTypeHeader: string | null): string | null {
  const normalized = contentTypeHeader?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!normalized.startsWith("image/") || normalized === "image/svg+xml") {
    return null;
  }
  return normalized;
}

/*
  Read the body up to the cap; null = over the cap (canceled mid-stream).
*/
export async function readBodyWithCap(response: Response): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (reader === undefined) {
    return new Uint8Array(0);
  }
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    totalBytes += value.byteLength;
    if (totalBytes > MAX_IMPORT_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export type RemoteImageFetchResult =
  | { isOk: true; url: URL; bytes: Uint8Array; contentType: string }
  | { isOk: false; message: string };

/*
  Fetch one image with every rail applied. Failures carry a friendly,
  user-facing message; callers answer them with a 422.
*/
export async function fetchRemoteImage(rawUrl: string): Promise<RemoteImageFetchResult> {
  const importUrl = parseImportUrl(rawUrl.trim());
  if (importUrl === null) {
    return {
      isOk: false,
      message: "That doesn't look like a web address — paste a full https:// image URL.",
    };
  }
  if (isBlockedHostname(importUrl.hostname)) {
    return {
      isOk: false,
      message: "That address points at a private network — we can only import public images.",
    };
  }

  /*
    1. Fetch the external image (deadline covers headers AND body read).
  */
  let imageResponse: Response;
  try {
    imageResponse = await fetch(importUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    return {
      isOk: false,
      message: "We couldn't reach that address — check the URL and try again.",
    };
  }
  if (!imageResponse.ok) {
    return {
      isOk: false,
      message: `That address answered with an error (${imageResponse.status}) — check the URL.`,
    };
  }
  const contentType = normalizeImageContentType(imageResponse.headers.get("content-type"));
  if (contentType === null) {
    return {
      isOk: false,
      message: "That address didn't give us an image — try a direct link to a PNG, JPG, GIF or WebP.",
    };
  }

  let bytes: Uint8Array | null;
  try {
    bytes = await readBodyWithCap(imageResponse);
  } catch {
    return {
      isOk: false,
      message: "The download was interrupted — check the URL and try again.",
    };
  }
  if (bytes === null) {
    return {
      isOk: false,
      message: "That image is larger than 10 MB — try a smaller one.",
    };
  }
  if (bytes.byteLength === 0) {
    return {
      isOk: false,
      message: "That address gave us an empty file — check the URL.",
    };
  }

  return { isOk: true, url: importUrl, bytes, contentType };
}
