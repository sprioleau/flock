import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_ATTACHMENT, readSentAttachment, takePicked, usePointingStore, type PickedArea } from "./pointing-store";

const PICTURE = "data:image/jpeg;base64,AAAA";
const AREA: PickedArea = { id: "a", box: { left: 0, top: 0, width: 1, height: 1 }, area: { documentId: "d", draftName: "D", blocks: [] }, isDrawing: true };

describe("what a message points at", () => {
  beforeEach(() => usePointingStore.setState({ mode: "off", areas: [], recording: null, sent: {} }));

  it("waits for a picture still being drawn when the message was sent", async () => {
    usePointingStore.getState().addArea(AREA);
    usePointingStore.getState().rememberSent({ messageId: "m1", attachment: { ...EMPTY_ATTACHMENT, ...takePicked() } });
    expect(usePointingStore.getState().areas).toEqual([]);
    const reading = readSentAttachment("m1");
    usePointingStore.getState().setAreaPicture({ id: "a", picture: PICTURE });
    expect((await reading).areas[0]?.area.picture).toBe(PICTURE);
  });

  it("goes without the picture when it takes too long", async () => {
    vi.useFakeTimers();
    usePointingStore.getState().rememberSent({ messageId: "m1", attachment: { ...EMPTY_ATTACHMENT, areas: [AREA] } });
    const reading = readSentAttachment("m1");
    await vi.advanceTimersByTimeAsync(3000);
    expect((await reading).areas[0]?.area.picture).toBeUndefined();
    vi.useRealTimers();
  });

  it("never lends one message's areas to another", async () => {
    usePointingStore.getState().rememberSent({ messageId: "m1", attachment: { ...EMPTY_ATTACHMENT, areas: [{ ...AREA, isDrawing: false }] } });
    expect(await readSentAttachment("m2")).toEqual(EMPTY_ATTACHMENT);
  });
});
