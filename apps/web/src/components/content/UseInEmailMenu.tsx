"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactElement, ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { STUDIO_PATH } from "@/lib/auth/config";
import { leavePendingImage, type PendingImage } from "./pending-image-insert";

const MAX_EMAILS_SHOWN = 6;

export function UseInEmailMenu({ sessionId, image, trigger, children }: { sessionId: string; image: PendingImage; trigger: ReactElement; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger}>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <RecentEmails sessionId={sessionId} image={image} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/*
  Mounted only while the menu is open, so the page never subscribes to the
  list of emails for nothing.
*/
function RecentEmails({ sessionId, image }: { sessionId: string; image: PendingImage }) {
  const router = useRouter();
  const emails = useQuery(api.canvases.listMyCanvases, { sessionId });
  const recent = (emails ?? []).filter((email) => email.entryDocumentId !== null).slice(0, MAX_EMAILS_SHOWN);

  function open(path: string) {
    leavePendingImage(image);
    router.push(path);
  }

  return (
    <>
      <DropdownMenuItem onClick={() => open(STUDIO_PATH)}>
        <PlusIcon />
        New email
      </DropdownMenuItem>
      {recent.length === 0 ? null : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Recent emails</DropdownMenuLabel>
            {recent.map((email) => (
              <DropdownMenuItem key={email.canvasId} onClick={() => open(`${STUDIO_PATH}?doc=${email.entryDocumentId}`)}>
                <span className="truncate">{email.title}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </>
      )}
    </>
  );
}
