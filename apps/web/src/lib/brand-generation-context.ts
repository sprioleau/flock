import type { BrandColor, BrandImageStyleDoc } from "./brand-kit";

export interface BrandGenerationAsset {
  name: string;
  kind: string;
  url: string;
  width?: number;
  height?: number;
  /*
    A few words on which masks keep the image whole and whether it has
    words in it (email-sdk formatImageFitHint), when it was analysed.
  */
  fitHint?: string;
}

export interface BrandGenerationContext {
  brandName: string;
  sourceUrl?: string;
  fonts: { heading: string; body: string };
  colors: BrandColor[];
  imageStyleDoc?: BrandImageStyleDoc;
  /*
    The brand's free-text notes, already sanitized by sanitizeBrandNotes.
  */
  notes?: string;
  assets: BrandGenerationAsset[];
}
