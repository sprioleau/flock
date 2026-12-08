import { isValidElement, type ReactElement, type ReactNode } from "react";
import { UserIcon } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import type { FlockIdentity } from "@/lib/auth/use-flock-auth";

/*
  The first toolbar slot must not change meaning while identity resolves.
  It used to show an envelope until the account menu (a person) arrived.
  No DOM here (vitest pins the node environment), so the components are
  called as plain functions over a stubbed useFlockAuth and their trees
  walked, as lib/auth/dashboard-exit.test.tsx does.
*/

const authState: { current: ReturnType<typeof makeAuth> } = {
  current: makeAuth({ isEnabled: false, identity: null }),
};

vi.mock("@/lib/auth/use-flock-auth", () => ({
  useFlockAuth: () => authState.current,
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState: (initial: unknown) => [
      typeof initial === "function" ? (initial as () => unknown)() : initial,
      () => {},
    ],
    useRef: (initial: unknown) => ({ current: initial }),
  };
});

import { EMAILS_PATH } from "@/lib/auth/config";
import { UserButton } from "@/lib/auth/UserButton";
import { ToolbarAccountSlot } from "./ToolbarAccountSlot";

function makeAuth(args: { isEnabled: boolean; identity: FlockIdentity | null | undefined }) {
  return {
    isEnabled: args.isEnabled,
    identity: args.identity,
    isUnclaimed: args.identity !== undefined && args.identity !== null && args.identity.isAnonymous,
    credits: null,
    magicLinkRequest: { status: "idle" } as const,
    sendMagicLink: async () => {},
    resetMagicLinkRequest: () => {},
    signOut: async () => {},
  };
}

interface ElementWithProps extends ReactElement {
  props: Record<string, unknown>;
}

function collectElements(node: ReactNode): ElementWithProps[] {
  const found: ElementWithProps[] = [];
  function visit(current: ReactNode): void {
    if (Array.isArray(current)) {
      for (const child of current) {
        visit(child as ReactNode);
      }
      return;
    }
    if (!isValidElement(current)) {
      return;
    }
    const element = current as ElementWithProps;
    found.push(element);
    visit(element.props.children as ReactNode);
    visit(element.props.render as ReactNode);
  }
  visit(node);
  return found;
}

const ANONYMOUS_IDENTITY: FlockIdentity = {
  id: "anonymous-user",
  email: "",
  isAnonymous: true,
};

describe("ToolbarAccountSlot", () => {
  it("shows the same person icon while identity resolves as the account menu it hands over to", () => {
    authState.current = makeAuth({ isEnabled: true, identity: undefined });
    const fallbackTree = collectElements(ToolbarAccountSlot());
    expect(fallbackTree.some((element) => element.type === UserIcon)).toBe(true);

    authState.current = makeAuth({ isEnabled: true, identity: ANONYMOUS_IDENTITY });
    const accountTree = collectElements(UserButton());
    expect(accountTree.some((element) => element.type === UserIcon)).toBe(true);
  });

  it("links back to your emails while there is no account menu", () => {
    authState.current = makeAuth({ isEnabled: false, identity: null });
    const links = collectElements(ToolbarAccountSlot()).filter(
      (element) => element.props.href === EMAILS_PATH,
    );
    expect(links).toHaveLength(1);
  });

  it("hands the slot to the account menu once there is an identity", () => {
    authState.current = makeAuth({ isEnabled: true, identity: ANONYMOUS_IDENTITY });
    const slot = ToolbarAccountSlot() as ElementWithProps;
    expect(slot.type).toBe(UserButton);
  });
});
