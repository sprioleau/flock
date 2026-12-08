import { v } from "convex/values";
import { query } from "./_generated/server";

/*
  Whether a link points at work the cleanup cron deleted because nobody
  claimed it in time, so the page can say so instead of "not found". The
  id is a capability the caller already holds; the answer reveals nothing
  else.
*/
export const getExpiredLink = query({
  args: { linkId: v.string() },
  returns: v.union(v.null(), v.object({ expiredAtMs: v.number() })),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("expiredLinks")
      .withIndex("by_linkId", (q) => q.eq("linkId", args.linkId))
      .first();
    return row === null ? null : { expiredAtMs: row.expiredAtMs };
  },
});
