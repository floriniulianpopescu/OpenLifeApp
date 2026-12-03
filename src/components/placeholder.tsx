import type { LucideIcon } from "lucide-react";

/** Temporary "coming soon" body for views that aren't built yet. */
export function Placeholder({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-24 text-center text-muted-foreground">
      <Icon className="size-10" />
      <p className="text-sm">{text}</p>
    </div>
  );
}
