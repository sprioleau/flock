import { loadGraphicFontFile } from "@/lib/graphics/fonts-server";
import { graphicFontQuerySchema } from "@/lib/graphics/graphics-client";

/*
  GET /api/graphics/font: the font file a graphic's words are drawn from.
  The editor and the bake read the same bytes, which is what makes their
  line breaks identical.
*/
export async function GET(request: Request) {
  const query = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = graphicFontQuerySchema.safeParse(query);
  if (!parsed.success) {
    return Response.json({ isOk: false, message: "That request isn't valid." }, { status: 400 });
  }
  const { family, weight, url } = parsed.data;
  const data = await loadGraphicFontFile({ font: { family, ...(url === undefined ? {} : { url }) }, weight });
  if (data === null) {
    return Response.json({ isOk: false, message: "That font couldn't be loaded." }, { status: 502 });
  }
  return new Response(data, { headers: { "Content-Type": "font/ttf", "Cache-Control": "public, max-age=86400, s-maxage=604800" } });
}
