import { describe, expect, it } from "vitest";
import { createImageCandidateStore } from "./image-candidates";

const image = { base64: "aGVsbG8=", mimeType: "image/png", alt: "A shoe", prompt: "a shoe" };

describe("image candidate store", () => {
  it("returns a candidate only to the person who generated it", () => {
    const store = createImageCandidateStore();
    const candidate = store.put({ ...image, ownerUserId: "alice" });
    expect(store.get({ candidateId: candidate.candidateId, ownerUserId: "alice" })?.alt).toBe("A shoe");
    expect(store.get({ candidateId: candidate.candidateId, ownerUserId: "bob" })).toBeNull();
  });

  it("forgets unapplied candidates once they expire", () => {
    let nowMs = 0;
    const store = createImageCandidateStore({ ttlMinutes: 30, now: () => nowMs });
    const candidate = store.put({ ...image, ownerUserId: "alice" });
    nowMs = 29 * 60_000;
    expect(store.get({ candidateId: candidate.candidateId, ownerUserId: "alice" })).not.toBeNull();
    nowMs = 31 * 60_000;
    expect(store.get({ candidateId: candidate.candidateId, ownerUserId: "alice" })).toBeNull();
  });

  it("drops the oldest candidate when full rather than growing without bound", () => {
    const store = createImageCandidateStore({ maxCandidates: 2 });
    const first = store.put({ ...image, ownerUserId: "alice" });
    const second = store.put({ ...image, ownerUserId: "alice" });
    const third = store.put({ ...image, ownerUserId: "alice" });
    expect(store.get({ candidateId: first.candidateId, ownerUserId: "alice" })).toBeNull();
    expect(store.get({ candidateId: second.candidateId, ownerUserId: "alice" })).not.toBeNull();
    expect(store.get({ candidateId: third.candidateId, ownerUserId: "alice" })).not.toBeNull();
  });
});
