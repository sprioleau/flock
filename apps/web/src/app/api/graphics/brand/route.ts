import { graphicBrandRequestSchema } from "@/lib/graphics/graphics-client";
import { resolveGraphicBrand } from "@/lib/graphics/resolve-brand";

/*
  POST /api/graphics/brand: the person's brand kit as graphics use it, with
  its logos measured. `documentId` picks the kit of that draft's email.
*/
export async function POST(request: Request) {
  const parsed = graphicBrandRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ isOk: false, message: "That request isn't valid." }, { status: 400 });
  }
  const brand = await resolveGraphicBrand(parsed.data);
  return Response.json({ isOk: true, brand });
}
