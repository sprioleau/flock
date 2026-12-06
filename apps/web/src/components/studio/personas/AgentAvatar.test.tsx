import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentAvatar, resolveAgentAvatarGlyph } from "./AgentAvatar";
import { getDraftPreviewAvatar } from "./AgentThumbnailField";

describe("AgentAvatar", () => {
  it("prefers an uploaded image, then an icon, then the initial", () => {
    expect(resolveAgentAvatarGlyph({ kind: "image", url: "https://x/a.png" }).kind).toBe("image");
    expect(resolveAgentAvatarGlyph({ kind: "icon", name: "Palette" }).kind).toBe("icon");
    expect(resolveAgentAvatarGlyph(undefined).kind).toBe("initial");
  });

  it("falls back to the initial when a stored icon name is unknown", () => {
    expect(resolveAgentAvatarGlyph({ kind: "icon", name: "NotAnIcon" }).kind).toBe("initial");
  });

  it("shows the agent's initial on its color when there is no thumbnail", () => {
    const markup = renderToStaticMarkup(<AgentAvatar name="tone police" color="#e11d48" />);
    expect(markup).toContain(">T<");
    expect(markup).toContain('fill="#e11d48"');
  });

  it("clips an uploaded image to the agent pentagon", () => {
    const markup = renderToStaticMarkup(
      <AgentAvatar name="Tone Police" color="#e11d48" avatar={{ kind: "image", url: "https://x/a.png" }} />,
    );
    expect(markup).toContain('href="https://x/a.png"');
    expect(markup).toMatch(/clip-path="url\(#[^"]+\)"/);
  });

  it("is named for assistive tech only when it stands alone", () => {
    expect(renderToStaticMarkup(<AgentAvatar name="QA" color="#000" />)).toContain('aria-hidden="true"');
    expect(
      renderToStaticMarkup(<AgentAvatar name="QA" color="#000" label="QA Reviewer" />),
    ).toContain('aria-label="QA Reviewer"');
  });
});

describe("thumbnail draft preview", () => {
  it("shows the saved thumbnail until the visitor picks something else", () => {
    const saved = { kind: "icon", name: "Palette" } as const;
    expect(getDraftPreviewAvatar({ kind: "unchanged" }, saved)).toEqual(saved);
    expect(getDraftPreviewAvatar({ kind: "icon", name: "ListChecks" }, saved)).toEqual({
      kind: "icon",
      name: "ListChecks",
    });
    expect(getDraftPreviewAvatar({ kind: "initial" }, saved)).toBeUndefined();
  });
});
