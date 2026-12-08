/*
  The one client path for "bring an image in from a web address". The Asset
  Library's From URL row and the image block's From URL row both call it, so
  both get the same rehosting route (/api/library/import-image) and the same
  messages. The route fetches the image server-side, copies it into Convex
  storage and registers it in the session's library, so a block never points
  at the original address.

  `kind` says which library shelf the copy lands on: an image set on a block
  marked as the logo is filed as a logo, like a confirmed brand kit logo.
*/

export type ImportedImageKind = "uploaded" | "logo";

export type ImportImageFromUrlResult =
  | { isOk: true; url: string }
  | { isOk: false; message: string };

const NOT_A_WEB_ADDRESS_MESSAGE = "Paste a full web address that starts with https://";
const GENERIC_FAILURE_MESSAGE = "Something went wrong. Please try again.";

/*
  Checked before any request: only http(s) addresses with a host go out.
  Returns the trimmed address, or null when it is not one.
*/
export function parseImageUrl(rawUrl: string): string | null {
  const trimmedUrl = rawUrl.trim();
  if (trimmedUrl === "") {
    return null;
  }
  try {
    const parsedUrl = new URL(trimmedUrl);
    const isWebProtocol = parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:";
    return isWebProtocol && parsedUrl.hostname !== "" ? trimmedUrl : null;
  } catch {
    return null;
  }
}

export async function importImageFromUrl({
  sessionId,
  url,
  kind = "uploaded",
  fetchImpl = fetch,
}: {
  sessionId: string;
  url: string;
  kind?: ImportedImageKind;
  fetchImpl?: typeof fetch;
}): Promise<ImportImageFromUrlResult> {
  const imageUrl = parseImageUrl(url);
  if (imageUrl === null) {
    return { isOk: false, message: NOT_A_WEB_ADDRESS_MESSAGE };
  }
  try {
    const response = await fetchImpl("/api/library/import-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, url: imageUrl, kind }),
    });
    const payload = (await response.json().catch(() => null)) as
      | { isOk: true; url: string }
      | { isOk: false; message?: string }
      | null;
    if (payload === null || !payload.isOk) {
      return { isOk: false, message: payload?.message ?? GENERIC_FAILURE_MESSAGE };
    }
    return { isOk: true, url: payload.url };
  } catch {
    return { isOk: false, message: GENERIC_FAILURE_MESSAGE };
  }
}
