/*
  Renders each Flock starter draft of a canvas to real email HTML (the same
  /api/render the preview uses) and takes a full-length screenshot, with
  the flockto.email/flock-demo images served from apps/web/public.

  Usage: node e2e/audit/flock-demo-render.mjs <canvasId> <label> [width]
  Output: ~/dev/sprioleau.dev/.flock-audit-round2/final/32-email-<n>-<label>.png
*/
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

const [canvasId, label = "probe", widthArg = "680"] = process.argv.slice(2);
const OUT_DIR = path.join(os.homedir(), "dev/sprioleau.dev/.flock-audit-round2/final");
const PUBLIC = path.resolve("public");
const convex = new ConvexHttpClient("http://127.0.0.1:3212");
const drafts = await convex.query(anyApi.documents.listDocumentsByCanvas, { canvasId });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: Number(widthArg), height: 900 }, deviceScaleFactor: 2 });
await page.route("https://flockto.email/flock-demo/**", (route) => {
  const file = new URL(route.request().url()).pathname;
  route.fulfill({ body: readFileSync(path.join(PUBLIC, file)), contentType: { png: "image/png", gif: "image/gif" }[file.split(".").pop()] ?? "image/jpeg" });
});
for (const [index, draft] of drafts.entries()) {
  const payload = await convex.query(anyApi.documents.getDocument, { documentId: draft._id });
  const doc = payload.doc ?? payload.document ?? payload;
  const response = await fetch("http://localhost:3120/api/render", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ document: doc }),
  });
  const { html } = await response.json();
  await page.setContent(html, { waitUntil: "networkidle" });
  const file = path.join(OUT_DIR, `32-email-${index + 1}-${label}.png`);
  await page.screenshot({ path: file, fullPage: true });
  console.log(draft.name, file, (html.length / 1024).toFixed(0) + "KB html");
}
await browser.close();
