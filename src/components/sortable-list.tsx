import type { ReactNode } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

interface Item {
  id: string;
}

interface Props<T extends Item> {
  items: T[];
  /** Item at index `from` was dropped at index `to`. */
  onReorder: (from: number, to: number) => void;
  renderItem: (item: T) => ReactNode;
  disabled?: boolean;
}

/**
 * Fractional sort order for moving `items[from]` to position `to`: halfway between its new
 * neighbours, so only the moved row is written (sync-friendly).
 */
export function fractionalOrder<T extends { sortOrder: number }>(items: T[], from: number, to: number): number {
  const moved = arrayMove(items, from, to);
  const prev = moved[to - 1]?.sortOrder;
  const next = moved[to + 1]?.sortOrder;
  if (prev !== undefined && next !== undefined) return (prev + next) / 2;
  if (prev !== undefined) return prev + 1;
  return (next ?? 0) - 1;
}

/**
 * Vertical list reordered by dragging the grip handle. The handle is the only drag target,
 * so scrolling the page by swiping over rows keeps working on touch screens.
 */
export function SortableList<T extends Item>({ items, onReorder, renderItem, disabled }: Props<T>) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = items.findIndex((i) => i.id === active.id);
    const to = items.findIndex((i) => i.id === over.id);
    if (from < 0 || to < 0) return;
    onReorder(from, to);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy} disabled={disabled}>
        <ul className="divide-y">
          {items.map((item) => (
            <SortableRow key={item.id} id={item.id} disabled={disabled}>
              {renderItem(item)}
            </SortableRow>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function SortableRow({ id, disabled, children }: { id: string; disabled?: boolean; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled,
  });

  return (
    <li
      ref={setNodeRef}
      data-slot="sortable-row"
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("relative flex min-h-12 items-center gap-2 bg-card py-1.5", isDragging && "z-10 rounded-lg shadow-md")}
    >
      {!disabled && (
        <button
          ref={setActivatorNodeRef}
          type="button"
          aria-label={t("common.dragToReorder")}
          className="-ml-1 flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" />
        </button>
      )}
      {children}
    </li>
  );
}
