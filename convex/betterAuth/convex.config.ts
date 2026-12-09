import { defineComponent } from "convex/server";

/*
  Better Auth's tables, installed locally (a "local install") instead of
  from the npm component's fixed schema.

  The name stays "betterAuth", the same name the npm component was mounted
  under, so the existing users, sessions and signing keys are the same rows:
  only the schema that describes them moved into this repo. The reason it
  moved is the MCP OAuth provider (convex/authMcp.ts), whose client, token
  and consent tables the npm component does not ship.
*/
const component = defineComponent("betterAuth");

export default component;
