import { AUTH_BASE_PATH } from "@/lib/auth/config";

/*
  The OAuth authorization request an MCP client started, as it reaches
  Flock's sign-in and consent pages.

  Better Auth sends the person to those pages with the original request in
  the query plus a signature over it (`sig`, `exp` and its own `ba_*`
  bookkeeping). Signing in by magic link takes longer than that signature
  lives (10 minutes) and happens in another tab, so the sign-in page does
  not try to keep the signed copy alive. Once the person is signed in it
  simply starts the authorization request again from the original
  parameters. That is safe because nothing in them is secret or trusted:
  Better Auth checks the client, redirect URI, PKCE challenge and resource
  afresh on every authorize call.
*/

const SIGNING_PARAMS = new Set(["sig", "exp", "ba_iat", "ba_param", "ba_pl"]);

/*
  `prompt=login` asks for a fresh sign-in, which the person just did;
  sending it again would loop back to the sign-in page forever.
*/
const SATISFIED_PROMPTS = new Set(["login", "select_account"]);

export type SearchParamsInput = Record<string, string | string[] | undefined> | URLSearchParams;

function toSearchParams(input: SearchParamsInput): URLSearchParams {
  if (input instanceof URLSearchParams) {
    return new URLSearchParams(input);
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      params.append(key, item);
    }
  }
  return params;
}

export function hasAuthorizeRequest(input: SearchParamsInput): boolean {
  const params = toSearchParams(input);
  return (params.get("client_id") ?? "").length > 0 && (params.get("redirect_uri") ?? "").length > 0;
}

/*
  Where the sign-in page sends a signed-in person: the authorize endpoint,
  with the client's original parameters and nothing of the signature.
*/
export function buildAuthorizeResumeUrl(input: SearchParamsInput): string {
  const params = toSearchParams(input);
  const resumed = new URLSearchParams();
  for (const [key, value] of params) {
    if (SIGNING_PARAMS.has(key)) {
      continue;
    }
    if (key === "prompt") {
      const remaining = value
        .split(" ")
        .filter((prompt) => prompt.length > 0 && !SATISFIED_PROMPTS.has(prompt));
      if (remaining.length > 0) {
        resumed.append(key, remaining.join(" "));
      }
      continue;
    }
    resumed.append(key, value);
  }
  return `${AUTH_BASE_PATH}/oauth2/authorize?${resumed.toString()}`;
}

/*
  The query string a page should hand back to itself (for example as a
  magic link's return path), exactly as received, signature included.
*/
export function toQueryString(input: SearchParamsInput): string {
  return toSearchParams(input).toString();
}

export type AuthorizeSummary = {
  clientId: string;
  /*
    Where the code goes once approved. Shown on the consent screen so the
    person can tell a real Claude callback from a look-alike app.
  */
  redirectHost: string | null;
};

export function readAuthorizeSummary(input: SearchParamsInput): AuthorizeSummary {
  const params = toSearchParams(input);
  let redirectHost: string | null = null;
  try {
    redirectHost = new URL(params.get("redirect_uri") ?? "").host || null;
  } catch {
    redirectHost = null;
  }
  return {
    clientId: params.get("client_id") ?? "",
    redirectHost,
  };
}
