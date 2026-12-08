/*
  The shape of the picture on an email's card in Your emails, as width over
  height. The card renders its thumbnail at exactly this ratio, so a picker
  that frames a crop at this ratio gets exactly what the card will show.
*/
export const EMAIL_CARD_THUMBNAIL_ASPECT = 4 / 5;

/*
  The stored choice, as listMyCanvases returns it (convex/canvases.ts).
  offsetY is the crop's top edge as a fraction (0 to 1) of the draft's
  rendered height at the card's width.
*/
export type EmailCardThumbnail =
  | { kind: "asset"; url: string }
  | { kind: "draftCrop"; documentId: string; offsetY: number };
