import { writeFileSync } from "node:fs";
import {
  applyOperation,
  createEmptyDocument,
  getPreviewParams,
  getSectionTemplate,
  renderToHTML,
  type EmailDocument,
  type GlobalStyles,
} from "/Users/temiloluwaprioleau/dev/flock/.claude/worktrees/integrate-gaps/packages/email-sdk/src/index";

const OUT = "/private/tmp/claude-502/s/688717961045/scratchpad/qb";

const THEMES: Record<string, GlobalStyles> = {
  coastal: {
    emailBackgroundColor: "#eef1ee",
    contentBackgroundColor: "#fbf8f1",
    buttonBackgroundColor: "#0f5f5c",
    buttonTextColor: "#ffffff",
    heading1TextColor: "#14302e",
    heading2TextColor: "#14302e",
    heading3TextColor: "#14302e",
    paragraphTextColor: "#3d4f4d",
    linkTextColor: "#0f5f5c",
    heading1FontFamily: "Georgia, serif",
    heading2FontFamily: "Georgia, serif",
  },
  ember: {
    emailBackgroundColor: "#0d0d0d",
    contentBackgroundColor: "#1a1716",
    buttonBackgroundColor: "#f97316",
    buttonTextColor: "#1a1716",
    heading1TextColor: "#faf5f0",
    heading2TextColor: "#faf5f0",
    heading3TextColor: "#faf5f0",
    paragraphTextColor: "#d6ccc2",
    linkTextColor: "#fdba74",
  },
};

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function build(templateIds: string[], globals: GlobalStyles): EmailDocument {
  let doc = createEmptyDocument();
  templateIds.forEach((id, index) => {
    const template = getSectionTemplate(id)!;
    const params = template.paramsSchema.parse({ ...getPreviewParams(template) });
    const built = template.build({ params, random: seeded(index + 3) });
    const result = applyOperation(doc, { name: "addSection", section: built.section, index, children: built.children });
    if (!result.isOk) throw new Error(JSON.stringify(result));
    doc = result.doc;
  });
  const themed = applyOperation(doc, { name: "applyTheme", globals });
  if (!themed.isOk) throw new Error("theme");
  return themed.doc;
}

for (const [name, globals] of Object.entries(THEMES)) {
  for (const id of ["quote-band", "hero-overlay"]) {
    /*
      Each shown between two ground sections so the band reads against the page.
    */
    const ids = id === "quote-band" ? ["cta", "quote-band", "stats", "cta"] : ["hero-overlay", "cta"];
    writeFileSync(`${OUT}/${id}-${name}.html`, await renderToHTML(build(ids, globals)));
  }
}
console.log("ok");
