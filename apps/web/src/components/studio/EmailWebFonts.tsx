import { buildWebFontHead, type WebFont } from "@flock/email-sdk";

/*
  Loads an email's web fonts into the studio, so the canvas and the previews
  show the type a reader will see. A stylesheet applies to the whole page
  it is loaded in, so only the font services are trusted with one; a font
  file can only ever add a typeface.
*/

const FONT_STYLESHEET_HOSTS = new Set(["fonts.googleapis.com", "fonts.bunny.net"]);

export function getStudioFontHead(webFonts: readonly WebFont[] | undefined): { stylesheets: string[]; fontFaces: string | undefined } {
  const { stylesheets, fontFaces } = buildWebFontHead(webFonts);
  return { stylesheets: stylesheets.filter((href) => FONT_STYLESHEET_HOSTS.has(new URL(href).hostname)), fontFaces };
}

export function EmailWebFonts({ webFonts }: { webFonts: readonly WebFont[] | undefined }) {
  const { stylesheets, fontFaces } = getStudioFontHead(webFonts);
  return (
    <>
      {stylesheets.map((href) => (
        <link key={href} rel="stylesheet" href={href} precedence="low" />
      ))}
      {fontFaces !== undefined && <style>{fontFaces}</style>}
    </>
  );
}
