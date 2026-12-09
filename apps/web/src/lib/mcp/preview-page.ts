import "server-only";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@convex/_generated/api";
import { emailDocumentSchema, renderToHTML } from "@flock/email-sdk";
import { verifyPreviewToken } from "./preview-link";

/*
  The two pages behind /p/<token> (app/p/[token]): the shell with the draft
  name, width toggle and editor link, and the raw email HTML it frames. Both
  verify the signed token, read the draft's current state and never cache.
  getDocumentByKey is a public Convex query (the id is the capability across
  the app), so no user session is needed to read it.
*/

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store, max-age=0",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
};

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const PAGE_STYLE = `
  body{margin:0;font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f3f4f6;color:#111827}
  header{display:flex;align-items:center;gap:16px;padding:10px 20px;background:#fff;border-bottom:1px solid #e5e7eb;position:sticky;top:0;z-index:1}
  h1{font-size:15px;margin:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .toggle{display:flex;border:1px solid #d1d5db;border-radius:8px;overflow:hidden}
  .toggle button{border:0;background:#fff;padding:6px 12px;font:inherit;cursor:pointer}
  .toggle button[aria-pressed="true"]{background:#111827;color:#fff}
  a.open{color:#111827;font-weight:600}
  main{display:flex;justify-content:center;padding:24px 12px}
  iframe{border:0;background:#fff;width:680px;max-width:100%;height:calc(100vh - 110px);box-shadow:0 1px 6px rgba(0,0,0,.12)}
  iframe.mobile{width:390px}
  .message{max-width:420px;margin:20vh auto;text-align:center;padding:0 16px}
`;

function renderMessagePage(message: string, status: number): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Flock preview</title><style>${PAGE_STYLE}</style></head><body><p class="message">${escapeHtml(message)}</p></body></html>`;
  return new Response(html, { status, headers: PAGE_HEADERS });
}

export function renderExpiredPage(): Response {
  return renderMessagePage("This preview link has expired. Ask Claude for a fresh one.", 404);
}

function renderShellPage({ name, emailUrl, editorUrl }: { name: string; emailUrl: string; editorUrl: string }): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(name)} · Flock preview</title><style>${PAGE_STYLE}</style></head><body>
<header><h1>${escapeHtml(name)}</h1>
<div class="toggle" role="group" aria-label="Preview width"><button type="button" data-width="desktop" aria-pressed="true">Desktop</button><button type="button" data-width="mobile" aria-pressed="false">Mobile</button></div>
<a class="open" href="${escapeHtml(editorUrl)}">Open in the Flock editor</a></header>
<main><iframe id="email" title="Email preview" sandbox="allow-popups allow-popups-to-escape-sandbox" src="${escapeHtml(emailUrl)}"></iframe></main>
<script>
document.querySelectorAll(".toggle button").forEach(function(button){button.addEventListener("click",function(){
document.querySelectorAll(".toggle button").forEach(function(other){other.setAttribute("aria-pressed",String(other===button))});
document.getElementById("email").className=button.dataset.width==="mobile"?"mobile":"";});});
</script></body></html>`;
  return new Response(html, { status: 200, headers: PAGE_HEADERS });
}

interface LoadedPreview {
  documentId: string;
  name: string;
  html: string;
}

async function loadPreview(token: string): Promise<LoadedPreview | Response> {
  const verified = verifyPreviewToken({ token });
  if (verified === null) {
    return renderExpiredPage();
  }
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (convexUrl === undefined) {
    return renderMessagePage("Previews are unavailable right now. Try again in a moment.", 503);
  }
  try {
    const payload = await new ConvexHttpClient(convexUrl).query(api.documents.getDocumentByKey, {
      documentKey: verified.documentId,
    });
    const parsed = payload === null ? null : emailDocumentSchema.safeParse(payload.doc);
    if (payload === null || parsed === null || !parsed.success) {
      return renderExpiredPage();
    }
    return { documentId: payload.documentId, name: payload.name, html: await renderToHTML(parsed.data) };
  } catch (error) {
    console.error("[preview] render failed", error);
    return renderMessagePage("Previews are unavailable right now. Try again in a moment.", 503);
  }
}

export async function respondPreviewPage({ token, origin }: { token: string; origin: string }): Promise<Response> {
  const loaded = await loadPreview(token);
  if (loaded instanceof Response) {
    return loaded;
  }
  return renderShellPage({
    name: loaded.name,
    emailUrl: `/p/${token}/email`,
    editorUrl: `${origin}/studio?doc=${loaded.documentId}`,
  });
}

export async function respondPreviewEmail({ token }: { token: string }): Promise<Response> {
  const loaded = await loadPreview(token);
  if (loaded instanceof Response) {
    return loaded;
  }
  return new Response(loaded.html, { status: 200, headers: PAGE_HEADERS });
}
