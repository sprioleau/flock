import type { ConvexReactClient } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

/*
  Renames a draft with a Convex optimistic update on every loaded draft
  list, so the frame label, the draft selector and the breadcrumb all show
  the new name at once. Convex rolls the update back if the mutation fails.
*/
export function renameDraft({
  convexClient,
  documentId,
  name,
}: {
  convexClient: ConvexReactClient;
  documentId: Id<"documents">;
  name: string;
}) {
  return convexClient.mutation(
    api.documents.renameDocument,
    { documentId, name },
    {
      optimisticUpdate: (localStore) => {
        for (const { args, value } of localStore.getAllQueries(api.documents.listDocumentsByCanvas)) {
          if (value === undefined) {
            continue;
          }
          localStore.setQuery(
            api.documents.listDocumentsByCanvas,
            args,
            value.map((draft) => (draft._id === documentId ? { ...draft, name } : draft)),
          );
        }
      },
    },
  );
}
