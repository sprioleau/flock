import { betterAuth } from "better-auth/minimal";
import type { GenericCtx } from "@convex-dev/better-auth";
import type { DataModel } from "../_generated/dataModel";
import { createAuthOptions } from "../auth";

/*
  Static instance for the Better Auth CLI only (`npx auth@1.7 generate`
  from this folder writes schema.ts). Nothing imports it at runtime.
*/
export const auth = betterAuth(createAuthOptions({} as GenericCtx<DataModel>));
