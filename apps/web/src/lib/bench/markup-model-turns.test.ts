import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

import { compileEditScript } from "@flock/markup";
import type { EmailDocument } from "@flock/email-sdk";
import { buildModelConversations } from "./markup-model-turns";

/*
  The real-model bench judges each turn with a deterministic check. A check
  that passes on the untouched document would count a turn the model never
  did as a success, and one that fails on a correct edit would count a good
  turn as a failure. So every check must fail on the document the turn
  starts from and pass once a correct level 1 edit is applied.
*/

const REFERENCE_SCRIPTS: Readonly<Record<string, string>> = {
  "sb-1-button-pill": "set btn_8a7w backgroundColor=#006241 textColor=#ffffff borderRadius=999",
  "sb-2-hero-copy":
    "text txt_e2at <h1>Your holiday cup is waiting.</h1>\ntext txt_fnw9 <p>Warm drinks, fresh bakes and a new Sugar Plum Cheese Danish, all in one stop.</p>",
  "sb-3-quote-section":
    'insert after=sec_womu <section><text><h2>"The Sugar Plum Danish is the first thing I order every December."</h2></text></section>',
  "sb-4-move-perks": "move sec_3mjc before=sec_womu",
  "sb-5-warm-theme": "theme emailBackgroundColor=#f6efe3 buttonBackgroundColor=#9b1c1f linkTextColor=#9b1c1f\nset btn_s6a2 backgroundColor=#9b1c1f\nset lnk_ah03 textColor=#9b1c1f",
  "pa-1-banner-copy": "text txt_sz7a <p>Free shipping and free returns all week</p>",
  "pa-2-headline-size": "text txt_7uvg <h1><span fontSize=48px color=#212428>The Season Sale</span></h1>",
  "pa-3-code": "text txt_ttqx <h2>PATAGO15</h2>\ntext txt_qmxm <p>Members take an extra 15% with code</p>",
  "pa-4-square-black-button": "set btn_vr8b borderRadius=0 backgroundColor=#000000",
  "pa-5-sand-background": "set sec_pr3l innerBackgroundColor=#efe6d6",
  "pa-6-add-line": "insert after=btn_vr8b <text><p>Sale prices shown in AUD.</p></text>",
  "pa-7-remove-banner": "remove sec_9lbb",
  "pa-8-footer-color": "set sec_0z9f innerBackgroundColor=#1f3d2b",
  "ab-1-issue-line": "text txt_9c3w <p>The Allbirds Journal · Issue 08</p>",
  "ab-2-link-label": "replace lnk_izq3 <link href=\"https://www.allbirds.com/products/canvas-cruiser\">Read chapter one →</link>",
  "ab-3-quote-navy": "set sec_d3e9 innerBackgroundColor=#1b2a41",
  "ab-4-solid-button": "set btn_qge9 backgroundColor=#000000 textColor=#ffffff",
  "ab-5-chapter-three": "insert into=sec_c2oe <text><h2>Chapter three: Tree Runner</h2><p>Light, breathable and made from trees.</p></text>",
  "ab-6-move-quote": "move sec_d3e9 after=sec_o4ct",
  "ab-7-remove-dividers": "remove div_ggum\nremove div_deqo",
  "ab-8-testimonials": 'insert before=sec_6dzk <section><text><p>"Comfiest shoes I own." Sam, Denver</p></text></section>',
  "sd-1-tone-down": "text txt_push <p>Our spring lot is going quickly, so reserve yours whenever you are ready.</p>",
  "sd-2-match-button": "set btn_scnd backgroundColor=#1f6f5c borderRadius=6",
  "sd-3-swap-columns": "move col_rght before=col_left",
  "sd-4-center-logo": "set img_logo align=center",
  "sd-5-catalog-hero": "insert before=sec_head <section><text><h1>Spring harvest is here</h1></text></section>",
};

function applyReference(doc: EmailDocument, turnId: string): EmailDocument {
  const script = REFERENCE_SCRIPTS[turnId];
  if (script === undefined) throw new Error(`No reference script for ${turnId}.`);
  const compiled = compileEditScript({ doc, script });
  if (!compiled.isOk) throw new Error(`Reference script for ${turnId} does not compile: ${compiled.error.message}`);
  return compiled.doc;
}

describe("markup model bench turn checks", () => {
  for (const conversation of buildModelConversations()) {
    test(`${conversation.name}: each check fails before its edit and passes after a correct one`, () => {
      let doc = conversation.doc;
      for (const turn of conversation.turns) {
        expect(turn.check({ before: doc, after: doc }), `${turn.id} passes with no edit`).not.toBeNull();
        const after = applyReference(doc, turn.id);
        expect(turn.check({ before: doc, after }), `${turn.id} rejects a correct edit`).toBeNull();
        doc = after;
      }
    });
  }

  test("a near miss still fails: a light green pill is not a dark green one", () => {
    const [starbucks] = buildModelConversations();
    const turn = starbucks!.turns[0]!;
    const compiled = compileEditScript({ doc: starbucks!.doc, script: "set btn_8a7w backgroundColor=#9be3bf textColor=#ffffff borderRadius=999" });
    if (!compiled.isOk) throw new Error(compiled.error.message);
    expect(turn.check({ before: starbucks!.doc, after: compiled.doc })).toMatch(/background/);
  });

  test("the fixture conversation starts from the new-draft request, not from an edit", () => {
    const [starbucks] = buildModelConversations();
    const toolNames = starbucks!.seedHistory.flatMap((message) =>
      message.role === "assistant" && typeof message.content !== "string"
        ? message.content.flatMap((part) => (part.type === "tool-call" ? [part.toolName] : []))
        : [],
    );
    expect(toolNames).toEqual(["readWebPage", "createDraft"]);
    expect(starbucks!.seedHistory.at(-1)?.role).toBe("assistant");
  });
});
