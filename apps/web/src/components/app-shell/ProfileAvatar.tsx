import type { Profile } from "@/lib/profile";
import { cn } from "@/lib/utils";

/*
  The round avatar collaborators see next to your cursor: your initials on
  your cursor color. An empty circle until the browser has read the name.
*/
export function ProfileAvatar({ profile, className }: { profile: Profile | null; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-white",
        className,
      )}
      style={profile === null ? undefined : { backgroundColor: profile.color }}
    >
      {profile?.initials}
    </span>
  );
}
