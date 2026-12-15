import { verifyMarkupLevel2 } from "@flock/markup";
import { describe, expect, it, vi } from "vitest";
import { buildBenchDocuments } from "./fixtures";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

/*
  The level 2 guarantees (packages/markup/src/level2/verify.ts) on every
  bench fixture: the view parses back to the same blocks and renders the
  same email, and every block and printed attribute can be edited through
  the view with exactly the operations level 1 would produce.
*/
describe("level 2 markup on the bench fixtures", () => {
  it.each(buildBenchDocuments().map((fixture) => [fixture.name, fixture.doc] as const))(
    "%s round-trips losslessly",
    async (_name, doc) => {
      expect(await verifyMarkupLevel2(doc)).toEqual([]);
    },
    30_000,
  );
});
