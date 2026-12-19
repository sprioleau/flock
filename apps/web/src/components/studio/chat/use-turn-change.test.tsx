// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createSampleDocument } from "@flock/email-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "@convex/_generated/dataModel";
import { useEditorStore } from "@/lib/editor-store";
import { useTurnChange } from "./use-turn-change";

const client = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("convex/react", async (importOriginal) => ({ ...(await importOriginal<object>()), useConvex: () => client }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function changeAt(afterVersion: number) {
  return { before: createSampleDocument(), after: createSampleDocument(), beforeVersion: 1, afterVersion };
}

function Probe({ batchId, editCount, isWanted }: { batchId: string; editCount: number; isWanted: boolean }) {
  const state = useTurnChange({ turn: { batchId, editCount }, isWanted });
  return <p>{state.name === "ready" ? `version ${state.change.afterVersion}` : state.name}</p>;
}

describe("useTurnChange", () => {
  let root: Root;
  let container: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    useEditorStore.setState({ documentId: "doc_1" as Id<"documents">, pendingOps: [] });
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    client.query.mockReset();
    vi.useRealTimers();
  });

  async function show(props: Parameters<typeof Probe>[0]): Promise<{ first: string | null; settled: string | null }> {
    act(() => root.render(<Probe {...props} />));
    const first = container.textContent;
    await act(() => vi.advanceTimersByTimeAsync(1000));
    return { first, settled: container.textContent };
  }

  it("reads again when a turn that looked finished makes another edit, once per edit count", async () => {
    client.query.mockResolvedValueOnce(changeAt(2)).mockResolvedValueOnce(changeAt(3));
    expect((await show({ batchId: "b1", editCount: 1, isWanted: true })).settled).toBe("version 2");
    expect(await show({ batchId: "b1", editCount: 2, isWanted: true })).toEqual({ first: "loading", settled: "version 3" });
    expect((await show({ batchId: "b1", editCount: 1, isWanted: true })).settled).toBe("version 2");
    expect(client.query).toHaveBeenCalledTimes(2);
  });

  it("reads nothing until it is wanted", async () => {
    await show({ batchId: "b2", editCount: 1, isWanted: false });
    expect(client.query).not.toHaveBeenCalled();
  });
});
