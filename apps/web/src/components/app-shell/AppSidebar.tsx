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
import { useState, type CSSProperties, type ReactNode } from "react";
import { activeBrandSectionSlug, BRAND_SECTIONS, type BrandSectionId } from "@/components/brand/brand-sections";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Logo } from "@/components/ui/logo";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { BRAND_PATH, DASHBOARD_PATH, EMAILS_PATH, FLOWS_PATH } from "@/lib/auth/config";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { cn } from "@/lib/utils";
import { AccountArea } from "./AccountArea";
import { rowStateClassName } from "./nav-styles";

/*
  The app's one left sidebar: Home, Emails, Flows and Brand, with Brand's
  sections nested under it, and the account at the bottom. Built on the
  shadcn Sidebar: it collapses to its icons (the toggle at the top, the
  rail on its edge or Cmd/Ctrl+B) and animates between the two widths.
  Collapsed, each icon shows its name in a tooltip.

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

/*
  The sidebar keeps the page's background rather than shadcn's grey, as
  before it could collapse.
*/
/*
  Rows take the selected style from rowStateClassName rather than the
  sidebar's own isActive, so every nav in the app shows the selected page
  the same way.
*/
const SIDEBAR_STYLE = {
  "--sidebar-width": "15rem",
  "--sidebar": "var(--background)",
} as CSSProperties;

export function AppSidebar({ children, isDefaultOpen }: { children: ReactNode; isDefaultOpen: boolean }) {
  const pathname = usePathname();
  return (
    <SidebarProvider defaultOpen={isDefaultOpen} style={SIDEBAR_STYLE} className="h-dvh min-h-0 overflow-hidden">
      <Sidebar collapsible="icon" aria-label="Primary">
        <SidebarHeader className="flex-row items-center justify-between gap-2 group-data-[collapsible=icon]:flex-col">
          <Link
            href={DASHBOARD_PATH}
            className="flex h-8 min-w-0 items-center gap-2 rounded-md px-1 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/50 group-data-[collapsible=icon]:px-1"
            aria-label="Flock home"
          >
            <Logo variant="logomark" className="size-6 shrink-0" />
            <span className="truncate transition-opacity duration-200 group-data-[collapsible=icon]:hidden">Flock</span>
          </Link>
          <SidebarToggle />
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarMenu className="gap-0.5">
              {NAV_ITEMS.map((item) => {
                const isActive = item.isActive(pathname);
                const Icon = item.icon;
                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      tooltip={item.label}
                      className={rowStateClassName(isActive)}
                      render={<Link href={item.href} aria-current={isActive ? "page" : undefined} />}
                    >
                      <Icon aria-hidden />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
              <BrandNavGroup pathname={pathname} />
            </SidebarMenu>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="border-t">
          <AccountArea />
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="min-h-0 min-w-0 overflow-y-auto">{children}</SidebarInset>
    </SidebarProvider>
  );
}

function SidebarToggle() {
  const { state } = useSidebar();
  const label = state === "expanded" ? "Collapse sidebar" : "Expand sidebar";
  return (
    <IconButtonTooltip label={label} side="right">
      <SidebarTrigger aria-label={label} className="size-8 text-muted-foreground hover:text-foreground" />
    </IconButtonTooltip>
  );
}

/*
  Brand and its sections. Open on the brand page, closed elsewhere until
  someone opens it. The caret turns to show which. With the sidebar
  collapsed there is no room for the sections, so Brand opens the
  sidebar and the group together.
*/
function BrandNavGroup({ pathname }: { pathname: string }) {
  const activeSlug = activeBrandSectionSlug(pathname);
  const isOnBrandPage = activeSlug !== null;
  const [isOpen, setIsOpen] = useState(isOnBrandPage);
  const { state, setOpen } = useSidebar();
  const isCollapsed = state === "collapsed";
  return (
    <Collapsible
      open={isOpen && !isCollapsed}
      onOpenChange={(nextIsOpen) => {
        if (isCollapsed) {
          setOpen(true);
          setIsOpen(true);
          return;
        }
        setIsOpen(nextIsOpen);
      }}
      render={<SidebarMenuItem />}
    >
      <CollapsibleTrigger
        render={
          <SidebarMenuButton
            tooltip="Brand"
            className={cn("group/brand", rowStateClassName(isCollapsed && isOnBrandPage), isOnBrandPage && "text-foreground")}
          />
        }
      >
        <PaletteIcon aria-hidden />
        <span className="flex-1">Brand</span>
        <ChevronRightIcon
          className="transition-transform duration-200 group-data-[panel-open]/brand:rotate-90"
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <SidebarMenuSub aria-label="Brand sections" className="mr-0 gap-0.5 pr-0">
          {BRAND_SECTIONS.map((section) => {
            const isActive = section.slug === activeSlug;
            const Icon = BRAND_SECTION_ICONS[section.id];
            return (
              <SidebarMenuSubItem key={section.slug}>
                <SidebarMenuSubButton
                  className={cn("h-8", rowStateClassName(isActive), "[&>svg]:text-current")}
                  render={<Link href={`${BRAND_PATH}/${section.slug}`} aria-current={isActive ? "page" : undefined} />}
                >
                  <Icon aria-hidden />
                  <span>{section.label}</span>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            );
          })}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  );
}
