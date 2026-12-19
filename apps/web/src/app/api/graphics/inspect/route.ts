import { graphicInspectRequestSchema } from "@/lib/graphics/graphics-client";
import { loadGraphicImage, toGraphicProduct } from "@/lib/graphics/load-image";

/*
  POST /api/graphics/inspect: the size of a product image, whether it is a
  cut-out and where it has ink. The same reading the bake uses, so the
  editor and the saved picture place it alike.
*/
export async function POST(request: Request) {
  const parsed = graphicInspectRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ isOk: false, message: "That request isn't valid." }, { status: 400 });
  }
  const loaded = await loadGraphicImage({ url: parsed.data.url });
  if (!loaded.isOk) {
    return Response.json({ isOk: false, message: loaded.message }, { status: 422 });
  }
  return Response.json({ isOk: true, product: toGraphicProduct(loaded.image) });
}
