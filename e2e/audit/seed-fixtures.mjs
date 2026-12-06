/*
  Seed the audit fixtures into the LOCAL Convex deployment the audit
  worktree runs against (never a cloud deployment: the script refuses any
  URL that is not loopback).

  Usage: node e2e/audit/seed-fixtures.mjs <convexUrl> <outFile>

  Strict auth mode (FLOCK_REQUIRE_AUTH_IDENTITY) must be off while this
  runs, because a plain HTTP client has no identity; capture.mjs flips it
  back afterwards. Fixtures are share-by-link documents, so any browser can
  open them.
*/
import { writeFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

const [convexUrl, outFile] = process.argv.slice(2);
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(convexUrl ?? "")) {
  throw new Error(`Refusing to seed a non-local deployment: ${convexUrl}`);
}
const client = new ConvexHttpClient(convexUrl);
const api = anyApi;
const SESSION_ID = "audit-fixture-session";

async function createDraft({ canvasId, name, canvasTitle, shouldSeedSample = false }) {
  return await client.mutation(api.documents.createDocument, {
    sessionId: SESSION_ID,
    ...(canvasId !== undefined ? { canvasId } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(canvasTitle !== undefined ? { canvasTitle } : {}),
    ...(shouldSeedSample ? { shouldSeedSample: true } : {}),
  });
}

/* A canvas with many drafts sorted into campaign groups. */
async function seedManyDraftsCanvas() {
  const first = await createDraft({ canvasTitle: "Audit: many drafts", name: "Spring hero" });
  const { canvasId } = first;
  const names = [
    "Spring follow-up",
    "Welcome 1",
    "Welcome 2",
    "Welcome 3",
    "Win-back offer",
    "Win-back last call",
    "Loose draft",
  ];
  const documentIds = [first.documentId];
  for (const name of names) {
    const { documentId } = await createDraft({ canvasId, name });
    documentIds.push(documentId);
  }
  const groups = {};
  for (const groupName of ["Spring launch", "Welcome series", "Win-back"]) {
    groups[groupName] = await client.mutation(api.draftGroups.create, {
      canvasId,
      name: groupName,
    });
  }
  const placement = [
    "Spring launch",
    "Spring launch",
    "Welcome series",
    "Welcome series",
    "Welcome series",
    "Win-back",
    "Win-back",
    null,
  ];
  for (const [index, documentId] of documentIds.entries()) {
    const groupName = placement[index];
    await client.mutation(api.draftGroups.moveDraft, {
      documentId,
      groupId: groupName === null ? null : groups[groupName],
    });
  }
  return { canvasId, documentId: documentIds[0], secondInGroupDocumentId: documentIds[1] };
}

/* A single-draft canvas holding every block type (Properties per block type). */
async function seedSampleCanvas() {
  return await createDraft({ canvasTitle: "Audit: every block", name: "Every block", shouldSeedSample: true });
}

/* A canvas with open comments and waiting agent findings. */
async function seedReviewCanvas() {
  const created = await createDraft({ canvasTitle: "Audit: review", name: "Review me", shouldSeedSample: true });
  const document = await client.query(api.documents.getDocument, { documentId: created.documentId });
  const blocks = Object.values(document?.doc ?? {}).filter((block) => block.type !== "root");
  const textBlock = blocks.find((block) => block.type === "text") ?? blocks[0];
  const buttonBlock = blocks.find((block) => block.type === "button") ?? blocks[1];
  const comments = [
    { block: textBlock, text: "Can we make this opening line shorter? It wraps to three lines on mobile." },
    { block: buttonBlock, text: "Button label should match the landing page: \"Shop the drop\"." },
    { block: null, text: "Overall: approved once the footer address is fixed." },
  ];
  for (const [index, comment] of comments.entries()) {
    await client.mutation(api.comments.createComment, {
      documentId: created.documentId,
      sessionId: SESSION_ID,
      authorName: index === 1 ? "Priya (approver)" : "Sam (reviewer)",
      anchor: { blockId: comment.block?.id ?? null, x: 0.5, y: 0.3 + index * 0.1 },
      context: {
        breadcrumb: comment.block === null ? "Email" : `Email › ${comment.block.type}`,
        ...(comment.block !== null ? { blockType: comment.block.type } : {}),
      },
      text: comment.text,
    });
  }
  await client.mutation(api.personaFindings.recordFindings, {
    documentId: created.documentId,
    findings: [
      {
        personaSlug: "builtin/tone-police",
        personaName: "Tone Police",
        personaColor: "#e11d48",
        patternKey: "audit-tone-1",
        title: "Opening line sounds pushy",
        description: "\"Act now or miss out\" clashes with the brand's relaxed voice. Try a warmer invitation.",
        targetBlockNames: ["Text"],
        targetBlockIds: [textBlock.id],
        ops: [],
        suggestedPrompt: "Rewrite the opening line in a warmer, relaxed tone.",
        targetSnapshots: {},
      },
      {
        personaSlug: "builtin/styling-recommender",
        personaName: "Styling Recommender",
        personaColor: "#0d9488",
        patternKey: "audit-style-1",
        title: "Button color is off-brand",
        description: "The button uses a default blue instead of the brand's primary color.",
        targetBlockNames: ["Button"],
        targetBlockIds: [buttonBlock.id],
        ops: [],
        suggestedPrompt: "Use the brand primary color on the main button.",
        targetSnapshots: {},
      },
    ],
  });
  return created;
}

const fixtures = {
  manyDrafts: await seedManyDraftsCanvas(),
  everyBlock: await seedSampleCanvas(),
  review: await seedReviewCanvas(),
  sessionId: SESSION_ID,
};
writeFileSync(outFile, JSON.stringify(fixtures, null, 2));
console.log(JSON.stringify(fixtures, null, 2));
