"use client";

import {
  ChevronRightIcon,
  FileTextIcon,
  FolderOpenIcon,
  HouseIcon,
  IdCardIcon,
  ImageIcon,
  LinkIcon,
  MailIcon,
  MessageSquareQuoteIcon,
  PaletteIcon,
  SwatchBookIcon,
  TypeIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { activeBrandSectionSlug, BRAND_SECTIONS, type BrandSectionId } from "@/components/brand/brand-sections";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Logo } from "@/components/ui/logo";
import { BRAND_PATH, DASHBOARD_PATH, EMAILS_PATH, FLOWS_PATH } from "@/lib/auth/config";
import { cn } from "@/lib/utils";
import { AccountArea } from "./AccountArea";

/*
  The app's one left sidebar: Home, Emails, Flows and Brand, with Brand's
  sections nested under it, and the account at the bottom.

  The editor and a single flow stay full screen and do not mount this; they
  carry a Flock logo menu (AppMenu) that leads back here instead.
*/

type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  isActive: (pathname: string) => boolean;
};

const NAV_ITEMS: readonly NavItem[] = [
  {
    label: "Home",
    href: DASHBOARD_PATH,
    icon: HouseIcon,
    isActive: (pathname) => pathname === DASHBOARD_PATH,
  },
  {
    label: "Emails",
    href: EMAILS_PATH,
    icon: MailIcon,
    isActive: (pathname) => pathname === EMAILS_PATH,
  },
  {
    label: "Flows",
    href: FLOWS_PATH,
    icon: WorkflowIcon,
    isActive: (pathname) => pathname === FLOWS_PATH || pathname.startsWith(`${FLOWS_PATH}/`),
  },
];

/*
  Icons live here rather than in brand-sections.ts so that registry stays
  free of React and testable in node.
*/
const BRAND_SECTION_ICONS: Record<BrandSectionId, LucideIcon> = {
  "email-design": FileTextIcon,
  identity: IdCardIcon,
  colors: SwatchBookIcon,
  fonts: TypeIcon,
  voice: MessageSquareQuoteIcon,
  links: LinkIcon,
  "image-style": ImageIcon,
  assets: FolderOpenIcon,
};

const ROW_CLASSNAME =
  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

function rowStateClassName(isActive: boolean) {
  return isActive
    ? "bg-muted font-medium text-foreground"
    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground";
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="flex h-dvh w-full overflow-hidden">
      <nav aria-label="Primary" className="flex w-60 shrink-0 flex-col border-r bg-background px-3 py-4">
        <Link
          href={DASHBOARD_PATH}
          className="mb-4 flex items-center gap-2 px-2 text-sm font-semibold"
          aria-label="Flock home"
        >
          <Logo variant="logomark" className="h-6 w-6" />
          <span>Flock</span>
        </Link>
        <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const isActive = item.isActive(pathname);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(ROW_CLASSNAME, rowStateClassName(isActive))}
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {item.label}
                </Link>
              </li>
            );
          })}
          <li>
            <BrandNavGroup pathname={pathname} />
          </li>
        </ul>
        <div className="mt-3 border-t pt-3">
          <AccountArea />
        </div>
      </nav>
      <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}

/*
  Brand and its sections. Open on the brand page, closed elsewhere until
  someone opens it. The caret turns to show which.
*/
function BrandNavGroup({ pathname }: { pathname: string }) {
  const activeSlug = activeBrandSectionSlug(pathname);
  const isOnBrandPage = activeSlug !== null;
  const [isOpen, setIsOpen] = useState(isOnBrandPage);
  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger
        className={cn(ROW_CLASSNAME, "group/brand", rowStateClassName(false), isOnBrandPage && "text-foreground")}
      >
        <PaletteIcon className="size-4 shrink-0" aria-hidden />
        <span className="flex-1 text-left">Brand</span>
        <ChevronRightIcon
          className="size-4 shrink-0 transition-transform duration-200 group-data-[panel-open]/brand:rotate-90"
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul aria-label="Brand sections" className="mt-0.5 ml-[1.0625rem] flex flex-col gap-0.5 border-l pl-2">
          {BRAND_SECTIONS.map((section) => {
            const isActive = section.slug === activeSlug;
            const Icon = BRAND_SECTION_ICONS[section.id];
            return (
              <li key={section.slug}>
                <Link
                  href={`${BRAND_PATH}/${section.slug}`}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(ROW_CLASSNAME, "py-1.5", rowStateClassName(isActive))}
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {section.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
