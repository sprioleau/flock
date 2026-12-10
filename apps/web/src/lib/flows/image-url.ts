import { validateUrlSyntax } from "@/lib/brand-kit-extraction/url-guard";

/*
  Image links on a flow can be pasted as http, and scraped brand pages
  often hand out http links too. The server only fetches https, so a plain
  http link to a public host is read over https instead. Local or private
  hosts, and anything that isn't http, are left alone for the caller to
  refuse.
*/
export function toSecureImageUrl(url: string): string {
  const trimmed = url.trim();
  if (!/^http:\/\//i.test(trimmed) || !validateUrlSyntax(trimmed).isAllowed) {
    return trimmed;
  }
  return `https://${trimmed.slice("http://".length)}`;
}
