/*
  Image links on a flow can be pasted as http, and scraped brand pages
  often hand out http links too. The server only fetches https, so a plain
  http link to a public host name is read over https instead. Local names
  and IP addresses are left alone for the caller to refuse.

  This runs in the browser too (the Image node stores links through it),
  so it only parses the link and never looks the host up.
*/
const LOCAL_NAME_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

function isPublicHostName(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || !host.includes(".") || LOCAL_NAME_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return false;
  }
  const isIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  const isIpv6 = host.startsWith("[");
  return !isIpv4 && !isIpv6;
}

export function toSecureImageUrl(url: string): string {
  const trimmed = url.trim();
  if (!/^http:\/\//i.test(trimmed)) {
    return trimmed;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }
  return isPublicHostName(parsed.hostname) ? `https://${trimmed.slice("http://".length)}` : trimmed;
}
