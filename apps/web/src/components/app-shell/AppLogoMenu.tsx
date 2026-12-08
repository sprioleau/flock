"use client";

import { useMutation } from "convex/react";
import { ChevronDownIcon, MailPlusIcon, PanelLeftIcon, WorkflowIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import { useSessionId } from "@/components/flows/use-session-id";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Logo } from "@/components/ui/logo";
import { useSidebar } from "@/components/ui/sidebar";
import { FLOWS_PATH, STUDIO_PATH } from "@/lib/auth/config";

/*
  The Flock logo at the top of the sidebar. The pages are already listed
  below it, so its menu starts new work and controls the sidebar itself.
*/
export function AppLogoMenu() {
  const router = useRouter();
  const sessionId = useSessionId();
  const createFlow = useMutation(api.flows.createFlow);
  const [isCreatingFlow, setIsCreatingFlow] = useState(false);
  const { state, toggleSidebar, hasKeyboardShortcut } = useSidebar();
  const isCollapsed = state === "collapsed";

  async function startFlow() {
    if (sessionId === null || isCreatingFlow) {
      return;
    }
    setIsCreatingFlow(true);
    try {
      const flowId = await createFlow({ sessionId });
      router.push(`${FLOWS_PATH}/${flowId}`);
    } finally {
      setIsCreatingFlow(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Flock menu"
        data-testid="app-logo-menu-trigger"
        className="flex h-8 min-w-0 items-center gap-1.5 rounded-md px-1 text-sm font-semibold outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 data-[popup-open]:bg-muted"
      >
        <Logo variant="logomark" className="size-6 shrink-0" />
        <span className="truncate group-data-[collapsible=icon]:hidden">Flock</span>
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground group-data-[collapsible=icon]:hidden" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="bottom" sideOffset={6} className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuItem render={<Link href={STUDIO_PATH} />}>
            <MailPlusIcon />
            New email
          </DropdownMenuItem>
          <DropdownMenuItem disabled={sessionId === null || isCreatingFlow} onClick={() => void startFlow()}>
            <WorkflowIcon />
            New flow
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={toggleSidebar}>
          <PanelLeftIcon />
          {isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          {hasKeyboardShortcut && <DropdownMenuShortcut>⌘B</DropdownMenuShortcut>}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
