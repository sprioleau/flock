import type { SocialPlatform } from "@/lib/social-links";
import { cn } from "@/lib/utils";

/*
  Each network's own favicon, so a row is recognizable at a glance. Read
  from a public favicon service by the network's domain; nothing about the
  person or the brand goes with the request.
*/
const PLATFORM_DOMAINS: Record<SocialPlatform, string> = {
  x: "x.com",
  facebook: "facebook.com",
  instagram: "instagram.com",
  linkedin: "linkedin.com",
  youtube: "youtube.com",
  github: "github.com",
  tiktok: "tiktok.com",
};

export function SocialPlatformIcon({ platform, className }: { platform: SocialPlatform; className?: string }) {
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={`https://www.google.com/s2/favicons?domain=${PLATFORM_DOMAINS[platform]}&sz=64`}
      alt=""
      aria-hidden
      width={16}
      height={16}
      className={cn("size-4 shrink-0 rounded-[3px]", className)}
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  );
}
