import type { EmailDocument } from "@flock/email-sdk";
import type { BrandKit } from "@/lib/brand-kit";

/*
  What a demo brand hands the draft builder: its kit (colors, fonts, logo,
  voice), a small library of photography, and a little copy to seed the
  campaigns with.
*/

export type DemoBrandImageRole = "hero" | "product" | "lifestyle" | "detail";

export type DemoBrandImage = {
  /*
    Site-relative ("/demo-brands/acme/hero-1.jpg") or absolute URL.
  */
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
};

export type DemoBrandInput = {
  slug: string;
  name: string;
  kit: BrandKit;
  images: DemoBrandImage[];
  tagline: string;
  /*
    3-6 product or campaign names.
  */
  products: string[];
};

export type DemoDraftOptions = {
  /*
    Prefixed onto site-relative asset paths (logo and images), e.g.
    "https://flock.example". Defaults to "" (paths stay relative).
  */
  assetOrigin?: string;
};

export type DemoDraft = {
  name: string;
  doc: EmailDocument;
};
