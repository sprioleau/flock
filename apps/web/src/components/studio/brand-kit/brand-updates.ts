import { buildBrandDismissalToken } from "./brand-pill-dismissals";

/*
  Which drafts are waiting on a brand update, as ONE pure rule shared by every
  place that signals it (the draft header dot and the toolbar's canvas dot), so
  a draft can never be "pending" in one spot and "current" in another.

  A draft is pending when getCanvasBrandStatus says it is "outdated" or
  "never-applied" and this client has not dismissed the canvas binding's
  current (kit, revision). "overridden" is a decision, not staleness, so it is
  never pending (brand-kit-user-control.md §14.5a).
*/

export interface BrandStatusDraft<DocumentId extends string = string> {
  documentId: DocumentId;
  name: string;
  state: string;
  targetVariation: { id: string; name: string };
}

export interface BrandStatusBinding {
  kitId: string;
  name: string;
  revision: number;
}

export interface PendingBrandUpdates<DocumentId extends string = string> {
  binding: BrandStatusBinding;
  /*
    The token a dismissal stores for this binding's current revision.
  */
  token: string;
  drafts: BrandStatusDraft<DocumentId>[];
}

const PENDING_STATES = new Set(["outdated", "never-applied"]);

export function getPendingBrandUpdates<DocumentId extends string>({
  binding,
  drafts,
  readDismissedToken,
}: {
  binding: BrandStatusBinding | null;
  drafts: readonly BrandStatusDraft<DocumentId>[];
  readDismissedToken: (documentId: DocumentId) => string | null;
}): PendingBrandUpdates<DocumentId> | null {
  if (binding === null) {
    return null;
  }
  const token = buildBrandDismissalToken({ kitId: binding.kitId, revision: binding.revision });
  const pendingDrafts = drafts.filter(
    (draft) => PENDING_STATES.has(draft.state) && readDismissedToken(draft.documentId) !== token,
  );
  return { binding, token, drafts: pendingDrafts };
}

/*
  "A", "A and B", "A, B and C", "A, B and 2 more". No serial comma (house
  style).
*/
export function joinDraftNames(names: readonly string[], maxNamed = 3): string {
  const quoted = names.map((name) => `“${name}”`);
  if (quoted.length <= 1) {
    return quoted[0] ?? "";
  }
  if (quoted.length <= maxNamed) {
    return `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
  }
  const remaining = quoted.length - (maxNamed - 1);
  return `${quoted.slice(0, maxNamed - 1).join(", ")} and ${remaining} more`;
}
