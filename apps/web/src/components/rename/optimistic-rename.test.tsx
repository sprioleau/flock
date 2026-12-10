import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { startRename } from "./optimistic-rename";
import { RenameSavedCheck } from "./RenameSavedCheck";

describe("startRename", () => {
  it("shows the trimmed name straight away and saves it", async () => {
    const rename = vi.fn().mockResolvedValue(undefined);
    const started = startRename({ currentName: "Draft 1", nextName: "  Launch  ", rename });

    expect(started?.name).toBe("Launch");
    expect(rename).toHaveBeenCalledWith("Launch");
    await expect(started?.settled).resolves.toEqual({ isSaved: true });
  });

  it("saves nothing for an empty or unchanged name", () => {
    const rename = vi.fn().mockResolvedValue(undefined);

    expect(startRename({ currentName: "Draft 1", nextName: "   ", rename })).toBeNull();
    expect(startRename({ currentName: "Draft 1", nextName: " Draft 1 ", rename })).toBeNull();
    expect(rename).not.toHaveBeenCalled();
  });

  it("reports a failed save instead of throwing, so the caller can revert", async () => {
    const error = new Error("offline");
    const started = startRename({
      currentName: "Draft 1",
      nextName: "Launch",
      rename: () => Promise.reject(error),
    });

    await expect(started?.settled).resolves.toEqual({ isSaved: false, error });
  });
});

describe("RenameSavedCheck", () => {
  it("announces the save only once it is confirmed", () => {
    expect(renderToStaticMarkup(<RenameSavedCheck status="saving" />)).toBe("");
    expect(renderToStaticMarkup(<RenameSavedCheck status="idle" />)).toBe("");

    const markup = renderToStaticMarkup(<RenameSavedCheck status="saved" />);
    expect(markup).toContain('role="status"');
    expect(markup).toContain("Name saved");
  });

  it("drops the fade animation for reduced motion", () => {
    expect(renderToStaticMarkup(<RenameSavedCheck status="saved" />)).toContain("motion-reduce:animate-none");
  });
});

describe("InlineRename", () => {
  it("shows the name as a button that opens the field, not as a field", async () => {
    const { InlineRename } = await import("./InlineRename");
    const markup = renderToStaticMarkup(
      <InlineRename name="Hero shots" rename={() => Promise.resolve()} ariaLabel="Group name" testId="group-name" />,
    );

    expect(markup).toContain("<button");
    expect(markup).toContain("Hero shots");
    expect(markup).toContain('aria-label="Group name: Hero shots. Click to rename"');
    expect(markup).not.toContain("<input");
  });
});
