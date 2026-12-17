import { describe, expect, it } from "vitest";
import { loadHeadlineFont, readStylesheetFaces } from "./headline-font";

const CSS = `
@font-face { font-family: 'Source Serif 4'; font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/s/serif-400-vietnamese.ttf) format('truetype'); unicode-range: U+0102-0103, U+1EA0-1EF9; }
@font-face { font-family: 'Source Serif 4'; font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/s/serif-400.ttf) format('truetype'); unicode-range: U+0000-00FF, U+0131; }
@font-face { font-family: 'Source Serif 4'; font-style: italic; font-weight: 400; src: url(https://fonts.gstatic.com/s/serif-400i.ttf) format('truetype'); }
@font-face { font-family: 'Source Serif 4'; font-style: normal; font-weight: 700; src: url(https://fonts.gstatic.com/s/serif-700.woff2) format('woff2'); }
@font-face { font-family: 'Inter'; font-style: normal; font-weight: 700; src: url(https://fonts.gstatic.com/s/inter-700.ttf) format('truetype'); }`;

const allow = async (url: string) => ({ isAllowed: true as const, url: new URL(url) });

function fakeFetch(files: Record<string, { type: string; body: Buffer | string }>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const file = files[String(input)];
    if (file === undefined) return new Response("missing", { status: 404 });
    return new Response(typeof file.body === "string" ? file.body : new Uint8Array(file.body), { status: 200, headers: { "content-type": file.type } });
  }) as typeof fetch;
}

const TTF = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(4000, 7)]);

describe("readStylesheetFaces", () => {
  it("keeps the family's upright Latin faces a renderer can read, nearest weight first", () => {
    const faces = readStylesheetFaces({ css: CSS, family: "Source Serif 4", weight: 700 });
    expect(faces.map((face) => face.url)).toEqual(["https://fonts.gstatic.com/s/serif-400.ttf"]);
  });
});

describe("loadHeadlineFont", () => {
  it("reads a TrueType file through the brand's Google Fonts stylesheet", async () => {
    const stylesheet = "https://fonts.googleapis.com/css2?family=Source+Serif+4:wght@400";
    const font = await loadHeadlineFont({
      family: "Source Serif 4",
      webFonts: [{ family: "Source Serif 4", url: stylesheet }],
      fetchImpl: fakeFetch({ [stylesheet]: { type: "text/css", body: CSS }, "https://fonts.gstatic.com/s/serif-400.ttf": { type: "font/ttf", body: TTF } }),
      guard: allow as never,
    });
    expect(font).toMatchObject({ family: "Source Serif 4", weight: 400 });
    expect(font!.data.byteLength).toBe(TTF.byteLength);
  });

  it("gives up on a WOFF2 file served under a plain URL rather than handing the renderer bytes it cannot read", async () => {
    const font = await loadHeadlineFont({
      family: "Brand Sans",
      webFonts: [{ family: "Brand Sans", url: "https://cdn.example.com/brand.woff" }],
      fetchImpl: fakeFetch({ "https://cdn.example.com/brand.woff": { type: "font/woff", body: Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(4000)]) } }),
      guard: allow as never,
    });
    expect(font).toBeNull();
  });

  it("never fetches an address the guard refuses", async () => {
    let calls = 0;
    const font = await loadHeadlineFont({
      family: "Brand Sans",
      webFonts: [{ family: "Brand Sans", url: "https://10.0.0.1/brand.ttf" }],
      fetchImpl: (async () => {
        calls += 1;
        return new Response(new Uint8Array(TTF), { headers: { "content-type": "font/ttf" } });
      }) as typeof fetch,
      guard: (async () => ({ isAllowed: false, reason: "private address" })) as never,
    });
    expect(font).toBeNull();
    expect(calls).toBe(0);
  });
});
