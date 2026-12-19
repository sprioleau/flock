"use client";

import {
  ChevronRightIcon,
  FileTextIcon,
  FolderOpenIcon,
  IdCardIcon,
  ImageIcon,
  LinkIcon,
  MailIcon,
  MessageSquareQuoteIcon,
  PaletteIcon,
  ShapesIcon,
  SwatchBookIcon,
  TypeIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { activeBrandSectionSlug, BRAND_SECTIONS, type BrandSectionId } from "@/components/brand/brand-sections";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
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
import { BRAND_PATH, CONTENT_PATH, EMAILS_PATH, FLOWS_PATH } from "@/lib/auth/config";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { cn } from "@/lib/utils";
import { AccountArea } from "./AccountArea";
import { AppLogoMenu } from "./AppLogoMenu";
import { rowStateClassName } from "./nav-styles";

/*
  The app's one left sidebar: Emails, Flows, the Content Studio and Brand, with Brand's
  sections nested under it, and the account at the bottom. Built on the
  shadcn Sidebar: it collapses to its icons (the toggle at the top, the
  rail on its edge or Cmd/Ctrl+B) and animates between the two widths.
  Collapsed, each icon shows its name in a tooltip.

  Every screen mounts it, the email editor and a single flow included, so
  the way to any page is always one click.
*/

type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  isActive: (pathname: string) => boolean;
};

const NAV_ITEMS: readonly NavItem[] = [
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
  {
    label: "Content Studio",
    href: CONTENT_PATH,
    icon: ShapesIcon,
    isActive: (pathname) => pathname === CONTENT_PATH || pathname.startsWith(`${CONTENT_PATH}/`),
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

export function AppSidebar({
  children,
  isDefaultOpen,
  isOverlay = false,
}: {
  children: ReactNode;
  isDefaultOpen: boolean;
  /*
    The editors: the sidebar stays at its icons and opens over the panels
    beside it, so it never takes room from the canvas.
  */
  isOverlay?: boolean;
}) {
  const pathname = usePathname();
  const [isOverlayOpen, setIsOverlayOpen] = useState(false);
  const sidebarRef = useRef<HTMLDivElement | null>(null);

  /*
    An open overlay closes on any click outside it and on leaving the page.
  */
  const [lastPathname, setLastPathname] = useState(pathname);
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setIsOverlayOpen(false);
  }
  useEffect(() => {
    if (!isOverlayOpen) {
      return;
    }
    function closeOnOutsidePointer(event: PointerEvent) {
      const target = event.target as Node | null;
      const isInsideSidebar = target !== null && sidebarRef.current?.contains(target) === true;
      const isInsidePopup = target instanceof Element && target.closest("[data-slot$='-content'], [role='menu']") !== null;
      if (!isInsideSidebar && !isInsidePopup) {
        setIsOverlayOpen(false);
      }
    }
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [isOverlayOpen]);

  const overlayProps = isOverlay ? { open: isOverlayOpen, onOpenChange: setIsOverlayOpen } : { defaultOpen: isDefaultOpen };
  return (
    <SidebarProvider {...overlayProps} hasKeyboardShortcut={!isOverlay} style={SIDEBAR_STYLE} className="h-dvh min-h-0 overflow-hidden">
      <Sidebar collapsible="icon" aria-label="Primary" isOverlay={isOverlay} ref={sidebarRef}>
        {/*
          The Flock logo and its menu sit above a divider, apart from the
          pages, the way a design tool keeps its app menu.
        */}
        <SidebarHeader className="flex-row items-center justify-between gap-2 border-b group-data-[collapsible=icon]:flex-col">
          <AppLogoMenu />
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
