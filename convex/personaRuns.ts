import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

/*
  Failed agent checks, visible to every tab.

  A check that fails used to look exactly like a clean pass: the card kept
  counting down to the next check and said "Nothing suggested yet." Now the
  /api/personas route records a failure row per agent in the run, and clears
  those rows when a later run for the same agents on the same email
  succeeds. The client reads listPersonaRunFailures reactively and shows
  "Couldn't finish this check" with a Try again button
  (apps/web/src/lib/personas/use-persona-check-state.ts).

  Public, like personas.setPersonaStatus: the route writes through an
  unauthenticated ConvexHttpClient. A stray write can only show or hide a
  failure note; it can never run or skip a model call.
*/

const failureReasonValidator = v.union(
  v.literal("busy"),
  v.literal("timeout"),
  v.literal("unreadable"),
  v.literal("unknown"),
);

/*
  Sanity cap on how many agents one write may touch (the runner batches at most 8).
*/
const MAX_PERSONAS_PER_WRITE = 8;

const failureRowValidator = v.object({
  personaSlug: v.string(),
  reason: failureReasonValidator,
  message: v.string(),
  failedAtMs: v.number(),
});

export const recordPersonaRunFailures = mutation({
  args: {
    documentId: v.id("documents"),
    personaSlugs: v.array(v.string()),
    reason: failureReasonValidator,
    message: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if ((await ctx.db.get(args.documentId)) === null) {
      return null;
    }
    const failedAtMs = Date.now();
    for (const personaSlug of args.personaSlugs.slice(0, MAX_PERSONAS_PER_WRITE)) {
      const existing = await ctx.db
        .query("personaRunFailures")
        .withIndex("by_documentId_and_personaSlug", (q) =>
          q.eq("documentId", args.documentId).eq("personaSlug", personaSlug),
        )
        .unique();
      const fields = { reason: args.reason, message: args.message.slice(0, 240), failedAtMs };
      if (existing === null) {
        await ctx.db.insert("personaRunFailures", {
          documentId: args.documentId,
          personaSlug,
          ...fields,
        });
      } else {
        await ctx.db.patch(existing._id, fields);
      }
    }
    return null;
  },
});

export const clearPersonaRunFailures = mutation({
  args: {
    documentId: v.id("documents"),
    personaSlugs: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    for (const personaSlug of args.personaSlugs.slice(0, MAX_PERSONAS_PER_WRITE)) {
      const existing = await ctx.db
        .query("personaRunFailures")
        .withIndex("by_documentId_and_personaSlug", (q) =>
          q.eq("documentId", args.documentId).eq("personaSlug", personaSlug),
        )
        .unique();
      if (existing !== null) {
        await ctx.db.delete(existing._id);
      }
    }
    return null;
  },
});

/*
  Every agent whose LAST check on this email failed. Bounded by the number
  of agents a person can enable, so a plain take is enough.
*/
export const listPersonaRunFailures = query({
  args: { documentId: v.id("documents") },
  returns: v.array(failureRowValidator),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("personaRunFailures")
      .withIndex("by_documentId", (q) => q.eq("documentId", args.documentId))
      .take(50);
    return rows.map((row) => ({
      personaSlug: row.personaSlug,
      reason: row.reason,
      message: row.message,
      failedAtMs: row.failedAtMs,
    }));
  },
});
