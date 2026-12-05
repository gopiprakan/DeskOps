import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";

export interface SearchableOption {
  value: string;
  label: string;
  hint?: string;
  disabled?: boolean;
}

interface SearchableSelectProps {
  id: string;
  label?: string;
  required?: boolean;
  value: string;
  onChange: (value: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  isLoading?: boolean;
  emptyMessage?: string;
  error?: string;
  allowClear?: boolean;
}

export function SearchableSelect({
  id,
  label,
  required = false,
  value,
  onChange,
  options,
  placeholder = "Select an option...",
  searchPlaceholder = "Search...",
  disabled = false,
  isLoading = false,
  emptyMessage = "No matching options found",
  error,
  allowClear = false,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();
  const labelId = useId();

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(normalized) ||
        (opt.hint && opt.hint.toLowerCase().includes(normalized)) ||
        opt.value.toLowerCase().includes(normalized)
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }

    searchInputRef.current?.focus();

    const handleMouseDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      {label ? (
        <label
          id={labelId}
          htmlFor={id}
          className="mb-1.5 block text-sm font-medium text-slate-800"
        >
          {label}
          {required ? " *" : ""}
        </label>
      ) : null}

      <div className="relative flex items-center">
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-labelledby={label ? labelId : undefined}
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-haspopup="listbox"
          onClick={() => setOpen((prev) => !prev)}
          className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors focus:border-sky-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 ${
            error
              ? "border-red-400 bg-white text-slate-900"
              : "border-slate-300 bg-white text-slate-900 hover:border-slate-400"
          }`}
        >
          <span className="truncate">
            {isLoading ? (
              <span className="text-slate-500">Loading options...</span>
            ) : selectedOption ? (
              <span>
                <span className="font-medium text-slate-900">
                  {selectedOption.label}
                </span>
                {selectedOption.hint ? (
                  <span className="ml-2 text-xs text-slate-500">
                    {selectedOption.hint}
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="text-slate-500">{placeholder}</span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {allowClear && value && !disabled ? (
              <span
                role="button"
                tabIndex={-1}
                aria-label={`Clear ${label ?? "selection"}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange("");
                }}
                className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            ) : null}
            <ChevronDown
              className={`h-4 w-4 text-slate-500 transition-transform ${
                open ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </span>
        </button>
      </div>

      {open && !disabled && (
        <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white shadow-lg">
          <div className="border-b border-slate-100 p-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-900 focus:border-sky-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <ul
            id={listboxId}
            role="listbox"
            className="max-h-56 overflow-y-auto py-1 text-sm"
          >
            {isLoading ? (
              <li className="px-3 py-2 text-xs text-slate-500">
                Loading options...
              </li>
            ) : filteredOptions.length === 0 ? (
              <li className="px-3 py-2 text-xs text-slate-500">{emptyMessage}</li>
            ) : (
              filteredOptions.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <li key={opt.value} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      disabled={opt.disabled}
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                        opt.disabled
                          ? "cursor-not-allowed text-slate-400"
                          : isSelected
                            ? "bg-sky-50 font-semibold text-sky-950"
                            : "text-slate-800 hover:bg-slate-50"
                      }`}
                    >
                      <span className="min-w-0 truncate">
                        <span className="block truncate font-medium">
                          {opt.label}
                        </span>
                        {opt.hint ? (
                          <span className="block truncate text-[11px] font-normal text-slate-500">
                            {opt.hint}
                          </span>
                        ) : null}
                      </span>
                      {isSelected ? (
                        <Check
                          className="h-3.5 w-3.5 shrink-0 text-sky-700"
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}

      {error ? (
        <p className="mt-1 text-xs text-red-700" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
