import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Tag palette; the key is stored in the database. Classes are listed in full so Tailwind keeps them. */
export const TAG_COLORS: Record<string, string> = {
  sky: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  emerald: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  amber: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  rose: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  violet: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  teal: "bg-teal-500/15 text-teal-700 dark:text-teal-300",
  orange: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  slate: "bg-slate-500/15 text-slate-700 dark:text-slate-300",
};
const COLOR_KEYS = Object.keys(TAG_COLORS);

/** Next colour for a new tag, cycling through the palette. */
export const nextTagColor = (existingCount: number) => COLOR_KEYS[existingCount % COLOR_KEYS.length];

interface Props extends Omit<ComponentProps<"span">, "color"> {
  name: string;
  color: string | null;
  /** Selectable chip (filters, pickers): dimmed when not selected. */
  selected?: boolean;
}

export function TagChip({ name, color, selected, className, ...props }: Props) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap",
        TAG_COLORS[color ?? "slate"] ?? TAG_COLORS.slate,
        selected === false && "bg-muted text-muted-foreground",
        selected === true && "ring-2 ring-current/40",
        className,
      )}
      {...props}
    >
      {name}
    </span>
  );
}

/** Solid dots in the same palette (full class names so Tailwind keeps them). */
const DOT_COLORS: Record<string, string> = {
  sky: "bg-sky-500",
  emerald: "bg-emerald-500",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
  violet: "bg-violet-500",
  teal: "bg-teal-500",
  orange: "bg-orange-500",
  slate: "bg-slate-500",
};

export function ColorDot({ color, className }: { color: string | null; className?: string }) {
  return <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", DOT_COLORS[color ?? "slate"] ?? DOT_COLORS.slate, className)} />;
}
