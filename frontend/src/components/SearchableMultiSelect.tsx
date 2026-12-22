import { Check, ChevronDown, Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { SelectOption } from "./SearchableSelect";

interface SearchableMultiSelectProps {
  label: string;
  selected: readonly string[];
  options: readonly SelectOption[];
  onChange: (nextSelected: string[]) => void;
  allLabel: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  maxSelected?: number;
}

export function SearchableMultiSelect({
  label,
  selected,
  options,
  onChange,
  allLabel,
  searchPlaceholder = "Type to filter…",
  disabled = false,
  maxSelected = 10,
}: SearchableMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLLIElement | null>>([]);
  const buttonId = useId();
  const listboxId = useId();

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const atLimit = selected.length >= maxSelected;

  const singleOption = useMemo(() => {
    if (selected.length !== 1) return null;
    const only = selected[0]!;
    return options.find((opt) => opt.value === only) ?? { value: only, label: only };
  }, [options, selected]);

  const filteredOptions = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return options;
    }
    return options.filter((opt) => {
      const hay = `${opt.label} ${opt.value} ${opt.code ?? ""} ${opt.keywords ?? ""}`.toLowerCase();
      return hay.includes(trimmed);
    });
  }, [options, query]);

  function handleToggleOpen() {
    if (disabled) return;
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        const firstSelectedIdx =
          selected.length > 0 ? options.findIndex((opt) => selectedSet.has(opt.value)) : 0;
        setActiveIndex(firstSelectedIdx >= 0 ? firstSelectedIdx : 0);
      }
      return next;
    });
  }

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }

    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 0);

    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    optionRefs.current.length = filteredOptions.length;
    if (!open || filteredOptions.length === 0) return;
    const clamped = Math.min(Math.max(activeIndex, 0), filteredOptions.length - 1);
    const activeEl = optionRefs.current[clamped];
    if (activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, open, filteredOptions.length]);

  function toggleOption(optValue: string) {
    if (selectedSet.has(optValue)) {
      onChange(selected.filter((item) => item !== optValue));
      return;
    }
    if (selected.length >= maxSelected) {
      return;
    }
    onChange([...selected, optValue]);
  }

  function handleClear() {
    onChange([]);
    searchInputRef.current?.focus();
  }

  function moveActive(key: string): boolean {
    if (filteredOptions.length === 0) return false;
    if (key === "ArrowDown") {
      setActiveIndex((prev) => (prev + 1) % filteredOptions.length);
      return true;
    }
    if (key === "ArrowUp") {
      setActiveIndex((prev) => (prev - 1 + filteredOptions.length) % filteredOptions.length);
      return true;
    }
    if (key === "Home") {
      setActiveIndex(0);
      return true;
    }
    if (key === "End") {
      setActiveIndex(filteredOptions.length - 1);
      return true;
    }
    return false;
  }

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (moveActive(event.key)) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter" && filteredOptions.length > 0) {
      event.preventDefault();
      const target = filteredOptions[activeIndex];
      if (target) {
        toggleOption(target.value);
      }
    }
  }

  function handleOptionKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    optValue: string,
  ) {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (moveActive(event.key)) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleOption(optValue);
    }
  }

  const activeOptionId =
    open && filteredOptions[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined;

  return (
    <div ref={containerRef} className="relative">
      <label
        htmlFor={buttonId}
        className="mb-1.5 block text-[11.5px] font-semibold tracking-[0.04em] text-ink-muted uppercase"
      >
        {label}
      </label>

      <button
        ref={triggerRef}
        id={buttonId}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={handleToggleOpen}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            const firstSelectedIdx =
              selected.length > 0 ? options.findIndex((opt) => selectedSet.has(opt.value)) : 0;
            setActiveIndex(firstSelectedIdx >= 0 ? firstSelectedIdx : 0);
            setOpen(true);
          }
        }}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[6px] border border-rule-strong bg-surface px-3 py-2 text-left text-[14px] text-ink transition-colors hover:bg-hover disabled:opacity-60"
      >
        <span className="flex min-w-0 items-center gap-2">
          {selected.length === 0 ? (
            <span className="truncate font-medium">{allLabel}</span>
          ) : selected.length === 1 && singleOption ? (
            <>
              {singleOption.code && (
                <span className="shrink-0 rounded-[4px] bg-recessed px-1.5 py-0.5 font-mono text-[12px] font-medium text-ink">
                  {singleOption.code}
                </span>
              )}
              <span className="truncate font-medium">{singleOption.label}</span>
            </>
          ) : (
            <span className="truncate font-semibold text-accent">
              {selected.length} selected
            </span>
          )}
        </span>
        <ChevronDown
          size={16}
          className={`shrink-0 text-ink-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div className="absolute right-0 left-0 z-40 mt-1.5 overflow-hidden rounded-[6px] border border-rule-strong bg-surface shadow-lg">
          <div className="flex items-center gap-2 border-b border-rule bg-recessed px-2.5 py-2">
            <Search size={15} className="shrink-0 text-ink-muted" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder={searchPlaceholder}
              aria-label={`Search ${label}`}
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              className="w-full bg-transparent text-[13.5px] text-ink placeholder:text-ink-muted focus:outline-none"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear filter text"
                onClick={() => {
                  setQuery("");
                  setActiveIndex(0);
                }}
                className="rounded p-1 text-ink-muted hover:text-ink"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-rule bg-canvas px-3 py-1.5 text-[11.5px]">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="tabular-nums font-mono font-medium text-ink-secondary">
                {selected.length} / {maxSelected} selected
              </span>
              {atLimit && (
                <span className="font-medium text-ink">Max {maxSelected} selected</span>
              )}
            </div>
            <button
              type="button"
              disabled={selected.length === 0}
              onClick={handleClear}
              className="shrink-0 rounded-[4px] px-1.5 py-0.5 font-semibold text-accent hover:bg-accent-tint disabled:opacity-40 disabled:hover:bg-transparent"
            >
              Clear
            </button>
          </div>

          <ul
            id={listboxId}
            role="listbox"
            aria-label={label}
            aria-multiselectable="true"
            className="max-h-[min(16rem,50vh)] overflow-y-auto py-1"
          >
            {filteredOptions.length === 0 ? (
              <li className="px-3 py-3 text-[13px] text-ink-muted">
                No matching options found.
              </li>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = selectedSet.has(opt.value);
                const isDisabled = !isSelected && atLimit;
                const isActive = idx === activeIndex;
                return (
                  <li
                    key={opt.value}
                    id={`${listboxId}-opt-${idx}`}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={isDisabled || undefined}
                  >
                    <button
                      type="button"
                      disabled={isDisabled}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onKeyDown={(e) => handleOptionKeyDown(e, opt.value)}
                      onClick={() => toggleOption(opt.value)}
                      className={`flex min-h-[42px] w-full items-center gap-2.5 px-3 py-2 text-left text-[13.5px] transition-colors ${
                        isDisabled
                          ? "cursor-not-allowed text-ink-muted opacity-50"
                          : isSelected
                            ? "bg-accent-tint font-medium text-accent"
                            : isActive
                              ? "bg-hover text-ink"
                              : "text-ink hover:bg-hover"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border ${
                          isSelected
                            ? "border-accent bg-accent text-accent-ink"
                            : "border-rule-strong bg-surface"
                        }`}
                      >
                        {isSelected && <Check size={11} strokeWidth={3} />}
                      </span>
                      <span className="flex min-w-0 items-center gap-2">
                        {opt.code && (
                          <span className="shrink-0 rounded-[4px] border border-rule bg-surface px-1.5 py-0.5 font-mono text-[11.5px] font-medium text-ink">
                            {opt.code}
                          </span>
                        )}
                        <span className="truncate">{opt.label}</span>
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
