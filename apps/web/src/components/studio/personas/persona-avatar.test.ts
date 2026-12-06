// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { PERSONA_AVATAR_ICON_NAMES } from "@convex/personas";
import schema from "@convex/schema";
import { AGENT_AVATAR_ICONS } from "./AgentAvatar";

/*
  Agent thumbnails end to end through the real persona mutations: built-ins
  ship an icon, a thumbnail set on a built-in lands on the visitor's copy,
  replaced images leave storage, and the server refuses thumbnails it could
  not render or could not safely delete later.
*/

const modules = import.meta.glob([
  "../../../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

const SESSION_ID = "session-avatar";
const TONE_POLICE_SLUG = "builtin/tone-police";

function createBackend() {
  return convexTest(schema, modules);
}

type Backend = ReturnType<typeof createBackend>;

async function storeImage(t: Backend): Promise<Id<"_storage">> {
  return await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(
      new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
    );
    /*
      convex-test records no content type for stored blobs; a real upload
      gets it from the POST's Content-Type header. Set it the same way.
    */
    await (ctx.db as unknown as { patch: (id: string, value: object) => Promise<void> }).patch(
      storageId,
      { contentType: "image/png" },
    );
    return storageId;
  });
}

async function readPersona(t: Backend, slug: string) {
  const rows = await t.query(api.personas.listPersonas, { sessionId: SESSION_ID });
  return rows.find((row) => row.slug === slug || row.slug.endsWith(slug.split("/")[1] ?? ""));
}

async function readTonePoliceMarkdown(t: Backend): Promise<string> {
  const rows = await t.query(api.personas.getPersonasBySlugs, { slugs: [TONE_POLICE_SLUG] });
  return rows[0]?.personaMarkdown ?? "";
}

describe("agent thumbnails", () => {
  it("offers exactly the icons the client can draw", () => {
    expect(Object.keys(AGENT_AVATAR_ICONS).sort()).toEqual([...PERSONA_AVATAR_ICON_NAMES].sort());
  });

  it("ships each built-in with its icon", async () => {
    const t = createBackend();
    await t.mutation(api.personas.seedBuiltInPersonas, {});
    const rows = await t.query(api.personas.listPersonas, {});
    const iconsByName = Object.fromEntries(
      rows.map((row) => [row.name, row.avatar?.kind === "icon" ? row.avatar.name : null]),
    );
    expect(iconsByName).toMatchObject({
      "Tone Police": "MessageSquareQuote",
      "Styling Recommender": "Palette",
      "QA Reviewer": "ListChecks",
      "Date Checker": "CalendarCheck",
    });
  });

  it("puts a thumbnail set on a built-in onto the visitor's copy and leaves the built-in alone", async () => {
    const t = createBackend();
    await t.mutation(api.personas.seedBuiltInPersonas, {});
    const storageId = await storeImage(t);
    const { savedSlug } = await t.mutation(api.personas.updatePersonaMarkdown, {
      slug: TONE_POLICE_SLUG,
      sessionId: SESSION_ID,
      personaMarkdown: await readTonePoliceMarkdown(t),
      avatar: { kind: "image", storageId },
    });

    expect(savedSlug).not.toBe(TONE_POLICE_SLUG);
    const copy = (await t.query(api.personas.getPersonasBySlugs, { slugs: [savedSlug] }))[0];
    expect(copy?.avatar?.kind).toBe("image");
    const builtIn = (
      await t.query(api.personas.getPersonasBySlugs, { slugs: [TONE_POLICE_SLUG] })
    )[0];
    expect(builtIn?.avatar).toEqual({ kind: "icon", name: "MessageSquareQuote" });
  });

  it("deletes a replaced thumbnail image and falls back to the built-in icon when cleared", async () => {
    const t = createBackend();
    await t.mutation(api.personas.seedBuiltInPersonas, {});
    const firstImageId = await storeImage(t);
    const markdown = await readTonePoliceMarkdown(t);
    const { savedSlug } = await t.mutation(api.personas.updatePersonaMarkdown, {
      slug: TONE_POLICE_SLUG,
      sessionId: SESSION_ID,
      personaMarkdown: markdown,
      avatar: { kind: "image", storageId: firstImageId },
    });
    await t.mutation(api.personas.updatePersonaMarkdown, {
      slug: savedSlug,
      sessionId: SESSION_ID,
      personaMarkdown: markdown,
      avatar: null,
    });

    const firstImageAfter = await t.run(async (ctx) => ctx.db.system.get(firstImageId));
    expect(firstImageAfter).toBeNull();
    const copy = (await t.query(api.personas.getPersonasBySlugs, { slugs: [savedSlug] }))[0];
    expect(copy?.avatar).toEqual({ kind: "icon", name: "MessageSquareQuote" });
  });

  it("refuses an icon outside the allow-list", async () => {
    const t = createBackend();
    await expect(
      t.mutation(api.personas.createPersona, {
        sessionId: SESSION_ID,
        name: "Link Checker",
        color: "#c026d3",
        cooldownSeconds: 60,
        personaMarkdown: "---\nname: Link Checker\n---\nYou check links.",
        avatar: { kind: "icon", name: "Skull" },
      }),
    ).rejects.toThrow(/not an available agent icon/);
  });

  it("refuses an image the Library already shows, so deleting it later cannot break the Library", async () => {
    const t = createBackend();
    const storageId = await storeImage(t);
    await t.mutation(api.assets.register, {
      sessionId: SESSION_ID,
      storageId,
      kind: "uploaded",
      name: "logo.png",
    });
    await expect(
      t.mutation(api.personas.createPersona, {
        sessionId: SESSION_ID,
        name: "Link Checker",
        color: "#c026d3",
        cooldownSeconds: 60,
        personaMarkdown: "---\nname: Link Checker\n---\nYou check links.",
        avatar: { kind: "image", storageId },
      }),
    ).rejects.toThrow(/already in use/);
    expect(await readPersona(t, "user/link-checker")).toBeUndefined();
  });
});
