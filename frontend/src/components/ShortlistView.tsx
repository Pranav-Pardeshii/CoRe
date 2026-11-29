import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, Download, GripVertical, Printer, Trash2 } from "lucide-react";
import { useState } from "react";
import { ApiClientError } from "../api/errors";
import type { SavedListItem } from "../api/types";
import { useAuth } from "../context/AuthContext";
import { type ImportLocalDraftResult, MAX_SHORTLIST_ITEMS } from "../hooks/useSavedShortlist";
import { buildShortlistCsv } from "../lib/formatters";

interface ShortlistViewProps {
  items: SavedListItem[];
  isLoading: boolean;
  isReordering?: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  onReorder: (orderedIds: number[]) => Promise<unknown>;
  onRemove: (itemId: number) => Promise<unknown>;
  onBrowseExplorer: () => void;
  onOpenAuthModal?: () => void;
  localDraftCount?: number;
  isImportingDraft?: boolean;
  onImportLocalDraft?: () => Promise<ImportLocalDraftResult>;
  onDiscardLocalDraft?: () => void;
}

interface SortableRowProps {
  item: SavedListItem;
  index: number;
  total: number;
  isReordering: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onMoveToPosition: (targetIndex: number) => void;
  onRemove: () => void;
}

function formatImportSummary(result: ImportLocalDraftResult): string {
  const { imported, skippedDuplicates, skippedLimit, failed } = result;
  const segments: string[] = [];

  if (imported > 0) {
    segments.push(`Added ${imported} ${imported === 1 ? "choice" : "choices"} to your account`);
  }
  if (skippedDuplicates > 0) {
    segments.push(`${skippedDuplicates} already saved`);
  }
  if (skippedLimit > 0) {
    segments.push(`${skippedLimit} kept on this device (${MAX_SHORTLIST_ITEMS}-choice limit reached)`);
  }
  if (failed > 0) {
    segments.push(`${failed} couldn't be saved right now and stayed on this device`);
  }

  if (segments.length === 0) {
    return "Your Option Form is up to date.";
  }
  return `${segments.join(" · ")}.`;
}

function SortableShortlistRow({
  item,
  index,
  total,
  isReordering,
  onMoveUp,
  onMoveDown,
  onMoveToPosition,
  onRemove,
}: SortableRowProps) {
  const [editingPosition, setEditingPosition] = useState(false);
  const [positionInput, setPositionInput] = useState(String(index + 1));

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: isReordering,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  function openPositionEditor() {
    if (isReordering || total <= 1) return;
    setPositionInput(String(index + 1));
    setEditingPosition(true);
  }

  function submitPositionEdit() {
    const parsed = Number.parseInt(positionInput.trim(), 10);
    setEditingPosition(false);
    if (!Number.isFinite(parsed)) return;
    const clampedTargetIndex = Math.min(Math.max(parsed, 1), total) - 1;
    if (clampedTargetIndex !== index) {
      onMoveToPosition(clampedTargetIndex);
    }
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`print-list-row flex flex-col gap-2.5 bg-surface px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between ${
        isDragging ? "z-20 ring-2 ring-accent" : ""
      }`}
    >
      <div className="flex min-w-0 items-start gap-3">
        <button
          type="button"
          disabled={isReordering}
          aria-label={`Drag to reorder preference ${index + 1}`}
          {...attributes}
          {...listeners}
          className="no-print mt-0.5 hidden h-9 w-8 shrink-0 cursor-grab items-center justify-center rounded text-ink-muted hover:bg-recessed hover:text-ink active:cursor-grabbing disabled:opacity-40 sm:flex"
        >
          <GripVertical size={16} />
        </button>

        {editingPosition ? (
          <>
            <form
              className="no-print mt-0.5 flex shrink-0 items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                submitPositionEdit();
              }}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setEditingPosition(false);
                }
              }}
            >
              <input
                type="number"
                min={1}
                max={total}
                autoFocus
                aria-label="Move preference to position"
                value={positionInput}
                onChange={(e) => setPositionInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setEditingPosition(false);
                  }
                }}
                className="tabular-nums h-8 w-14 rounded-[4px] border border-accent bg-surface px-1.5 text-center font-mono text-[12.5px] font-semibold text-ink"
              />
              <button
                type="submit"
                className="h-8 rounded-[4px] bg-accent px-2 text-[11.5px] font-semibold text-accent-ink hover:bg-accent-hover"
              >
                Go
              </button>
            </form>
            <span className="print-only hidden tabular-nums font-mono text-[12.5px] font-semibold">
              #{index + 1}
            </span>
          </>
        ) : (
          <button
            type="button"
            disabled={isReordering || total <= 1}
            onClick={openPositionEditor}
            title={total > 1 ? "Click to jump to a position" : undefined}
            aria-label={`Preference #${index + 1}. Click to move to another position`}
            className="tabular-nums mt-0.5 inline-flex min-h-[30px] min-w-[36px] shrink-0 items-center justify-center rounded-[4px] border border-rule-strong bg-recessed px-2 py-0.5 font-mono text-[12.5px] font-semibold text-ink transition-colors hover:border-accent hover:text-accent disabled:cursor-default disabled:hover:border-rule-strong disabled:hover:text-ink"
          >
            #{index + 1}
          </button>
        )}

        <div className="min-w-0">
          {item.branch_code && (
            <div className="tabular-nums font-mono text-[12px] font-medium text-ink-muted">
              Choice Code: {item.branch_code}
            </div>
          )}
          <div className="text-[14.5px] font-semibold leading-snug text-ink">
            {item.college_name}
          </div>
          <div className="mt-0.5 text-[13px] text-ink-secondary">{item.branch_name}</div>
        </div>
      </div>

      <div className="no-print flex items-center justify-end gap-1.5">
        <button
          type="button"
          disabled={isReordering || index === 0}
          aria-label={`Move ${item.college_name} up`}
          onClick={onMoveUp}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[4px] border border-rule-strong bg-surface text-ink hover:bg-hover disabled:opacity-40"
        >
          <ArrowUp size={16} />
        </button>
        <button
          type="button"
          disabled={isReordering || index === total - 1}
          aria-label={`Move ${item.college_name} down`}
          onClick={onMoveDown}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[4px] border border-rule-strong bg-surface text-ink hover:bg-hover disabled:opacity-40"
        >
          <ArrowDown size={16} />
        </button>
        <button
          type="button"
          disabled={isReordering}
          aria-label={`Remove ${item.college_name} from shortlist`}
          onClick={onRemove}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[4px] border border-danger/30 bg-surface text-danger hover:bg-danger-tint disabled:opacity-40"
        >
          <Trash2 size={16} />
        </button>
      </div>
    </li>
  );
}

export function ShortlistView({
  items,
  isLoading,
  isReordering = false,
  errorMessage,
  onRetry,
  onReorder,
  onRemove,
  onBrowseExplorer,
  onOpenAuthModal,
  localDraftCount = 0,
  isImportingDraft = false,
  onImportLocalDraft,
  onDiscardLocalDraft,
}: ShortlistViewProps) {
  const { isAuthenticated, username } = useAuth();
  const [actionError, setActionError] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function commitOrder(nextList: SavedListItem[]) {
    if (isReordering) {
      return;
    }
    setActionError(null);
    try {
      await onReorder(nextList.map((item) => item.id));
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        setActionError(err.message);
      } else if (err instanceof Error && err.message) {
        setActionError(err.message);
      } else {
        setActionError("Couldn't update preference order right now. Please try again.");
      }
    }
  }

  function handleDragEnd(event: DragEndEvent) {
    if (isReordering) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = items.findIndex((i) => i.id === active.id);
    const newIndex = items.findIndex((i) => i.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    void commitOrder(arrayMove(items, oldIndex, newIndex));
  }

  function handleStepMove(index: number, delta: -1 | 1) {
    if (isReordering) return;
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    void commitOrder(arrayMove(items, index, target));
  }

  function handleMoveToPosition(fromIndex: number, targetIndex: number) {
    if (isReordering) return;
    if (targetIndex < 0 || targetIndex >= items.length || fromIndex === targetIndex) return;
    void commitOrder(arrayMove(items, fromIndex, targetIndex));
  }

  async function handleDelete(itemId: number) {
    setActionError(null);
    try {
      await onRemove(itemId);
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        setActionError(err.message);
      } else if (err instanceof Error && err.message) {
        setActionError(err.message);
      } else {
        setActionError("Couldn't remove that item right now. Please try again.");
      }
    }
  }

  async function handleImportDraft() {
    if (!onImportLocalDraft || isImportingDraft) return;
    setActionError(null);
    setImportSummary(null);
    try {
      const result = await onImportLocalDraft();
      setImportSummary(formatImportSummary(result));
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        setActionError(err.message);
      } else {
        setActionError("Couldn't import your local choices right now. Please try again.");
      }
    }
  }

  function handleDiscardDraft() {
    setImportSummary(null);
    onDiscardLocalDraft?.();
  }

  function handleDownloadCsv() {
    const csv = buildShortlistCsv(items);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "core-cap-option-form.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <section aria-label="My CAP Option Form Shortlist" className="mt-2">
      {/* Print-only A4 Header */}
      <div className="print-only mb-4 hidden border-b border-black pb-2">
        <h1 className="font-display text-[20px] font-semibold">
          CoRe — MHT-CET CAP Option Form Preference Sheet
        </h1>
        <p className="mt-1 text-[12px]">
          {isAuthenticated && username ? `Account: ${username}` : "Saved on this device"} · Total
          preferences: {items.length}
        </p>
      </div>

      {/* Authenticated local draft import banner */}
      {isAuthenticated && localDraftCount > 0 && (
        <div
          role="region"
          aria-label="Local draft choices"
          className="no-print mb-3 flex flex-col gap-3 rounded-[6px] border border-accent/35 bg-accent-tint px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-[13.5px] font-medium text-ink">
            You have{" "}
            <span className="tabular-nums font-mono font-semibold">{localDraftCount}</span>{" "}
            {localDraftCount === 1 ? "choice" : "choices"} saved locally on this device.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isImportingDraft}
              onClick={() => void handleImportDraft()}
              className="min-h-[38px] rounded-[4px] bg-accent px-3 py-1.5 text-[12.5px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60"
            >
              {isImportingDraft ? "Importing…" : "Import into account"}
            </button>
            <button
              type="button"
              disabled={isImportingDraft}
              onClick={handleDiscardDraft}
              className="min-h-[38px] rounded-[4px] border border-rule-strong bg-surface px-3 py-1.5 text-[12.5px] font-medium text-ink-secondary hover:bg-hover hover:text-ink disabled:opacity-60"
            >
              Discard local draft
            </button>
          </div>
        </div>
      )}

      {importSummary && (
        <div
          role="status"
          aria-live="polite"
          className="no-print mb-3 flex items-center justify-between gap-3 rounded-[6px] border border-safe/35 bg-safe-tint px-4 py-2.5 text-[13px] font-medium text-safe"
        >
          <span>{importSummary}</span>
          <button
            type="button"
            onClick={() => setImportSummary(null)}
            className="text-[12px] font-semibold underline hover:no-underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="print-list-container rounded-[6px] border border-rule-strong bg-surface">
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-rule bg-recessed px-4 py-3.5 sm:px-5">
          <div>
            <h1 className="font-display text-[21px] font-semibold text-ink">
              My CAP Option Form
            </h1>
            <p className="mt-0.5 text-[13px] text-ink-secondary">
              <span className="tabular-nums font-mono font-semibold text-ink">
                {items.length} / {MAX_SHORTLIST_ITEMS}
              </span>{" "}
              choices saved · Top choice is Preference #1
            </p>
          </div>

          {items.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadCsv}
                className="flex min-h-[44px] items-center gap-1.5 rounded-[4px] border border-rule-strong bg-surface px-3 py-1.5 text-[13px] font-medium text-ink hover:bg-hover"
              >
                <Download size={15} />
                <span>Download Option Form (CSV)</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="flex min-h-[44px] items-center gap-1.5 rounded-[4px] border border-rule-strong bg-surface px-3 py-1.5 text-[13px] font-medium text-ink hover:bg-hover"
              >
                <Printer size={15} />
                <span>Print</span>
              </button>
            </div>
          )}
        </div>

        {/* Non-blocking guest mode sync banner */}
        {!isAuthenticated && items.length > 0 && (
          <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-canvas px-4 py-2.5 sm:px-5">
            <p className="text-[12.5px] text-ink-secondary">
              Saved on this device only. Sign in to sync your Option Form across devices.
            </p>
            {onOpenAuthModal && (
              <button
                type="button"
                onClick={onOpenAuthModal}
                className="min-h-[34px] rounded-[4px] border border-rule-strong bg-surface px-2.5 py-1 text-[12px] font-semibold text-ink hover:bg-hover"
              >
                Sign in to sync
              </button>
            )}
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="no-print border-b border-danger/30 bg-danger-tint px-4 py-2.5 text-[13px] text-danger"
          >
            {actionError}
          </div>
        )}

        {isLoading ? (
          <div className="divide-y divide-rule p-4" aria-busy="true">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="py-3">
                <div className="h-4 w-2/3 animate-pulse rounded bg-recessed" />
              </div>
            ))}
          </div>
        ) : errorMessage ? (
          <div role="alert" className="px-6 py-10 text-center">
            <p className="text-[14px] font-medium text-danger">{errorMessage}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 min-h-[40px] rounded-[4px] border border-rule-strong bg-surface px-4 py-2 text-[13px] font-medium text-ink hover:bg-hover"
            >
              Retry
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <h2 className="font-display text-[19px] font-semibold text-ink">
              Your Option Form is empty
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-[13.5px] text-ink-secondary">
              Search eligible colleges in the Explorer and tap &ldquo;Save&rdquo; on branches you
              want to include in your CAP preference order.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={onBrowseExplorer}
                className="min-h-[42px] rounded-[4px] bg-accent px-4 py-2 text-[13.5px] font-semibold text-accent-ink hover:bg-accent-hover"
              >
                Open College Explorer
              </button>
              {!isAuthenticated && onOpenAuthModal && (
                <button
                  type="button"
                  onClick={onOpenAuthModal}
                  className="min-h-[42px] rounded-[4px] border border-rule-strong bg-surface px-4 py-2 text-[13.5px] font-medium text-ink hover:bg-hover"
                >
                  Already have an account? Sign in
                </button>
              )}
            </div>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
              <ol className="divide-y divide-rule">
                {items.map((item, idx) => (
                  <SortableShortlistRow
                    key={item.id}
                    item={item}
                    index={idx}
                    total={items.length}
                    isReordering={isReordering}
                    onMoveUp={() => handleStepMove(idx, -1)}
                    onMoveDown={() => handleStepMove(idx, 1)}
                    onMoveToPosition={(targetIdx) => handleMoveToPosition(idx, targetIdx)}
                    onRemove={() => void handleDelete(item.id)}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
      </div>
    </section>
  );
}
