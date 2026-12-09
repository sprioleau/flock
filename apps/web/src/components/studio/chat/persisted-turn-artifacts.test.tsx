import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Id } from "@convex/_generated/dataModel";
import { MOCK_BRAND_KIT } from "@/lib/brand-kit";
import type { FlockChatMessage } from "@/lib/chat-contract";
import { ChatMessageList } from "./ChatMessageList";
import {
  buildTurnArtifactNodes,
  getPersistedBrandKitJobIds,
  PersistedTurnArtifact,
  type PersistedTurnArtifactView,
} from "./persisted-turn-artifacts";

/*
  The transcript as another device (or a reload) sees it: the brand card comes
  from the reference stored on the turn that asked for the scan, not from this
  browser's own latest scan.
*/
const JOB_ID = "job_acme" as Id<"brandKitGenerationJobs">;
const KIT_ID = "kit_acme" as Id<"brandKits">;

function brandKitArtifact(
  overrides: Partial<PersistedTurnArtifactView> = {},
): PersistedTurnArtifactView {
  return {
    kind: "brandKit",
    jobId: JOB_ID,
    job: {
      jobId: JOB_ID,
      sourceUrl: "https://acme.test/",
      status: "succeeded",
      step: "complete",
      brandKitId: KIT_ID,
      createdAtMs: 100,
      updatedAtMs: 200,
    },
    brandKit: { ...MOCK_BRAND_KIT, name: "Acme", kitId: KIT_ID } as PersistedTurnArtifactView["brandKit"],
    ...overrides,
  };
}

function userMessage(id: string, text: string): FlockChatMessage {
  return { id, role: "user", parts: [{ type: "text", text }] } as FlockChatMessage;
}

describe("a stored brand card in the transcript", () => {
  it("draws the same card from the saved kit", () => {
    const markup = renderToStaticMarkup(<PersistedTurnArtifact artifact={brandKitArtifact()} />);

    expect(markup).toContain('data-testid="brand-kit-chat-artifact"');
    expect(markup).toContain('aria-label="Open Acme brand kit"');
    expect(markup).toContain("Add a brand kit based on acme.test");
  });

  it("says the kit was deleted instead of drawing an empty card", () => {
    for (const artifact of [
      brandKitArtifact({ brandKit: null }),
      brandKitArtifact({ job: null, brandKit: null }),
    ]) {
      const markup = renderToStaticMarkup(<PersistedTurnArtifact artifact={artifact} />);
      expect(markup).toContain("Brand kit deleted");
      expect(markup).not.toContain('data-testid="brand-kit-chat-artifact"');
    }
  });

  it("sits right after the turn that asked for it", () => {
    const markup = renderToStaticMarkup(
      <ChatMessageList
        messages={[
          userMessage("user:brand", "Make a brand kit from acme.test"),
          userMessage("user:later", "Now write the launch email"),
        ]}
        error={undefined}
        isAwaitingResponse={false}
        isTurnInProgress={false}
        onApprovalResponse={vi.fn()}
        turnArtifacts={buildTurnArtifactNodes([
          { turnId: "user:brand", artifacts: [brandKitArtifact()] },
          { turnId: "user:later" },
        ])}
      />,
    );

    const requestIndex = markup.indexOf("Make a brand kit from acme.test");
    const cardIndex = markup.indexOf('aria-label="Open Acme brand kit"');
    const laterIndex = markup.indexOf("Now write the launch email");
    expect(requestIndex).toBeGreaterThan(-1);
    expect(cardIndex).toBeGreaterThan(requestIndex);
    expect(cardIndex).toBeLessThan(laterIndex);
  });

  /*
    This browser also draws its latest scan live; once a turn stores that same
    scan, the live copy must step aside or the card shows twice.
  */
  it("lists the scans the stored turns already show", () => {
    expect(
      getPersistedBrandKitJobIds([
        { turnId: "user:brand", artifacts: [brandKitArtifact()] },
        { turnId: "assistant:plain" },
      ]),
    ).toEqual(new Set([JOB_ID]));
  });
});
