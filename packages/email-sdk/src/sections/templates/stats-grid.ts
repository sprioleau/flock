import {
  createSectionComposer,
  headingNode,
  paragraphNode,
  textDocOf,
  textRun,
  type LeafSpec,
} from "../build-helpers";
import { defineSectionTemplate } from "../types";
import { statsParamsSchema } from "./stats";

/*
  `stats-grid` — the same two to four numbers as `stats`, set as a two-by-two
  grid of tiles with large left-aligned figures and a rule between the rows.
  One row of numbers reads as a band; a grid on the ground
  reads as a report, and stays clear of a banded lead above it, which suits
  a year in review or a results email (2 of 55 in the 2026-12-15 Email Love
  audit). Same params as stats, so either re-cuts as the other.
*/

const STAT_FONT_SIZE = 40;

export const statsGridTemplate = defineSectionTemplate({
  id: "stats-grid",
  name: "Stats grid",
  category: "social-proof",
  useWhen: "2–4 headline numbers as a 2×2 grid.",
  paramsSchema: statsParamsSchema,
  contentRequirements: {
    copyParams: [],
    listParams: [{ param: "stats", minimumCount: 2 }],
    imageCount: 0,
  },
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    if (params.headline !== undefined) {
      composer.addLeaf({
        kind: "text",
        text: textDocOf([headingNode({ level: 2, content: params.headline })]),
        textAlign: "left",
      });
    }
    const tile = (stat: (typeof params.stats)[number]): LeafSpec => ({
      kind: "text",
      text: textDocOf([
        headingNode({
          level: 2,
          content: [textRun(stat.value, [{ type: "textStyle", attrs: { fontSize: `${STAT_FONT_SIZE}px` } }])],
        }),
        paragraphNode(stat.label),
      ]),
      textAlign: "left",
    });
    for (let start = 0; start < params.stats.length; start += 2) {
      composer.addLeaf({ kind: "divider" });
      const pair = params.stats.slice(start, start + 2);
      composer.addColumns([
        { widthPercent: 50, verticalAlign: "top", leaves: [tile(pair[0]!)] },
        { widthPercent: 50, verticalAlign: "top", leaves: pair[1] === undefined ? [] : [tile(pair[1])] },
      ]);
    }
    return composer.finish();
  },
});
