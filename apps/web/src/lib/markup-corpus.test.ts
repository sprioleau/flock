import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { checkDocumentIntegrity, emailDocumentSchema, renderToHTML, type EmailDocument } from "@flock/email-sdk";
import { blockToMarkup, compileEditScript, formatEditScriptError, fromMarkup, toMarkup } from "@flock/markup";
import { importHtmlEmail } from "./html-email-import";

/*
  MARKUP CONFORMANCE OVER REAL EMAILS.

  102 MIT-licensed HTML emails (packages/markup/corpus, see its NOTICE.md:
  Postmark, React Email, SendGrid, Cerberus, Mailgun and others, transactional
  and long marketing layouts) go through the whole path a document takes:

    HTML → importHtmlEmail → JSON doc → markup → JSON doc → rendered HTML

  The importer is lossy by design (email HTML is far richer than Flock's
  blocks). Everything AFTER it must be lossless, and this suite checks it four
  ways for every email, with no model calls:

  1. toMarkup → fromMarkup gives back the identical JSON document;
  2. that document renders to byte-identical HTML;
  3. the edit path is lossless too: `replace` of every section with its own
     markup, and `text` of every text block with its own body, change nothing;
  4. the parsed document still passes the SDK schema and integrity checks.

  Set MARKUP_CORPUS_REPORT=<file> to also write per-email size statistics.
*/

const CORPUS_ROOT = path.resolve(__dirname, "../../../../packages/markup/corpus/html");

interface CorpusEmail {
  name: string;
  html: string;
}

function readCorpus(): CorpusEmail[] {
  return readdirSync(CORPUS_ROOT).flatMap((source) =>
    readdirSync(path.join(CORPUS_ROOT, source))
      .filter((file) => file.endsWith(".html"))
      .sort()
      .map((file) => ({
        name: `${source}/${file}`,
        html: readFileSync(path.join(CORPUS_ROOT, source, file), "utf8"),
      })),
  );
}

function normalize(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, inner) =>
      inner !== null && typeof inner === "object" && !Array.isArray(inner)
        ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
        : inner,
    ),
  );
}

function stripIdsFromRender(html: string): string {
  return html;
}

const CORPUS = readCorpus();
const stats: Record<string, unknown>[] = [];

describe("markup conformance corpus", () => {
  test("the corpus is present and large", () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(100);
  });

  for (const email of CORPUS) {
    test(email.name, async () => {
      const { document: doc } = importHtmlEmail({ html: email.html, baseUrl: "https://example.com/" });

      const markup = toMarkup(doc);
      const back = fromMarkup(markup);
      expect(normalize(back)).toEqual(normalize(doc));
      expect(normalize(fromMarkup(toMarkup(doc, { shouldIndent: false })))).toEqual(normalize(doc));
      expect(emailDocumentSchema.safeParse(back).success).toBe(true);
      expect(checkDocumentIntegrity(back).errors).toEqual([]);

      const [originalHtml, roundTrippedHtml] = await Promise.all([renderToHTML(doc), renderToHTML(back)]);
      expect(stripIdsFromRender(roundTrippedHtml)).toBe(stripIdsFromRender(originalHtml));

      const sectionIds = (doc.root?.childrenIds ?? []) as string[];
      if (sectionIds.length > 0) {
        const replaceEverySection = sectionIds
          .map((sectionId) => `replace ${sectionId} ${blockToMarkup(doc, sectionId)}`)
          .join("\n");
        const replaced = compileEditScript({ doc, script: replaceEverySection });
        if (!replaced.isOk) throw new Error(formatEditScriptError(replaced.error));
        expect(normalize(replaced.doc)).toEqual(normalize(doc));
      }

      const textBlocks = Object.values(doc).filter((block) => block.type === "text");
      if (textBlocks.length > 0) {
        const rewriteEveryText = textBlocks
          .map((block) => {
            const blockMarkup = blockToMarkup(doc, block.id);
            const body = blockMarkup.slice(blockMarkup.indexOf(">") + 1, blockMarkup.lastIndexOf("</text>"));
            return `text ${block.id} ${body}`;
          })
          .join("\n");
        const rewritten = compileEditScript({ doc, script: rewriteEveryText });
        if (!rewritten.isOk) throw new Error(formatEditScriptError(rewritten.error));
        expect(normalize(rewritten.doc)).toEqual(normalize(doc));
      }

      stats.push({
        name: email.name,
        htmlBytes: email.html.length,
        blockCount: Object.keys(doc).length,
        jsonCompact: JSON.stringify(doc),
        markup,
      });
    }, 30_000);
  }

  test("write the report when asked", () => {
    const reportPath = process.env.MARKUP_CORPUS_REPORT;
    if (reportPath !== undefined && reportPath !== "") writeFileSync(reportPath, JSON.stringify(stats));
    expect(stats.length).toBe(CORPUS.length);
  });
});

export type { EmailDocument };
