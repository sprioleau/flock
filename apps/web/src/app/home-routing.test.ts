import { beforeEach, describe, expect, it, vi } from "vitest";

/*
  The front door no longer asks who you are: anyone without a claimed
  account goes straight into a demo-brand canvas, and a claimed account goes
  back to its work.
*/
const state: { visitor: "signed-out" | "anonymous" | "claimed"; isEnabled: boolean } = {
  visitor: "signed-out",
  isEnabled: true,
};

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock("@/lib/auth/auth-server", () => ({
  readVisitorStateSafely: async () => state.visitor,
}));
vi.mock("@/lib/auth/config", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/config")>("@/lib/auth/config");
  return { ...actual, isAuthEnabled: () => state.isEnabled };
});

async function visitHome(): Promise<string> {
  const { default: Home } = await import("./page");
  try {
    await Home();
  } catch (error) {
    return (error as Error).message.replace("REDIRECT:", "");
  }
  throw new Error("Home rendered instead of redirecting");
}

describe("the front door", () => {
  beforeEach(() => {
    state.visitor = "signed-out";
    state.isEnabled = true;
  });

  it("drops a new visitor straight into a demo-brand canvas", async () => {
    expect(await visitHome()).toBe("/start");
  });

  it("reopens the canvas of an anonymous visitor who comes back", async () => {
    state.visitor = "anonymous";
    expect(await visitHome()).toBe("/start");
  });

  it("sends a claimed account to its dashboard", async () => {
    state.visitor = "claimed";
    expect(await visitHome()).toBe("/dashboard");
  });

  it("sends everyone to the dashboard when auth is off", async () => {
    state.isEnabled = false;
    expect(await visitHome()).toBe("/dashboard");
  });
});
