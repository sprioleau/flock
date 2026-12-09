import type { BrandKit } from "@/lib/brand-kit";

export type DemoBrandImageRole = "hero" | "product" | "lifestyle" | "detail";

/*
  A locally hosted homepage image. `src` is a root-relative public path
  ("/demo-brands/<slug>/<file>"); width and height are the file's real pixels.
*/
export interface DemoBrandImage {
  src: string;
  alt: string;
  width: number;
  height: number;
  role: DemoBrandImageRole;
  /*
    The product this photo shows, named as it is in the brand's product list.
    A draft captions and links the photo with it, so the words under a
    picture always describe the picture.
  */
  label?: string;
}

export interface DemoBrand {
  slug: string;
  name: string;
  kit: BrandKit;
  images: DemoBrandImage[];
  tagline: string;
  products: string[];
}
