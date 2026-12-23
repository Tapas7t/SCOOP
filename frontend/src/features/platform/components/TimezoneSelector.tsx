import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDownIcon, SearchIcon } from '../../../components/icons';
import { formatReadableTimezone, formatUtcOffset, getTimezoneOptions } from './timezones';

interface TimezoneSelectorProps {
  value: string;
  onChange: (ianaTimezone: string) => void;
  error?: string;
}

export function TimezoneSelector({ value, onChange, error }: TimezoneSelectorProps) {
  const id = useId();
  const listboxId = `${id}-listbox`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const optionId = (index: number) => `${id}-option-${String(index)}`;

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const options = useMemo(() => getTimezoneOptions(), []);
  const selected = useMemo(
    () =>
      options.find((opt) => opt.id === value) ?? {
        id: value,
        label: formatReadableTimezone(value).label,
        region: formatReadableTimezone(value).region,
        offset: formatUtcOffset(value),
        searchText: value.toLowerCase(),
      },
    [options, value],
  );

  const filtered = useMemo(() => {
    // "new york" finds America/New_York.
    const words = query.toLowerCase().replaceAll('_', ' ').split(/\s+/).filter(Boolean);
    return options.filter((opt) => words.every((word) => opt.searchText.includes(word)));
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 0);
    }
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const openList = () => {
    setQuery('');
    setActiveIndex(
      Math.max(
        options.findIndex((opt) => opt.id === value),
        0,
      ),
    );
    setOpen(true);
  };
  const closeList = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  const selectOption = (tz: string) => {
    onChange(tz);
    closeList();
  };

  return (
    <div ref={containerRef} className="relative">
      <label htmlFor={id} className="block text-sm font-medium text-gray-700">
        Time zone
      </label>

      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-haspopup="listbox"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : hintId}
        onClick={() => {
          if (open) closeList();
          else openList();
        }}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            openList();
          }
        }}
        className={`mt-1 flex min-h-10 w-full items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 text-left text-sm text-gray-900 focus:outline-2 focus:outline-offset-0 ${
          error ? 'border-red-500 focus:outline-red-500' : 'border-gray-300 focus:outline-brand-500'
        }`}
      >
        {value === '' ? (
          <span className="text-gray-500">Select a time zone</span>
        ) : (
          <span className="min-w-0 truncate">
            <span className="font-medium text-gray-900">{selected.label}</span>{' '}
            <span className="text-xs text-gray-500 tabular-nums">
              · {selected.id} · {selected.offset}
            </span>
          </span>
        )}
        <ChevronDownIcon className="size-4 shrink-0 text-gray-500" />
      </button>

      {open && (
        <div
          onBlur={(e) => {
            // Tabbed away: don't leave the list open over the next field.
            if (e.relatedTarget && !containerRef.current?.contains(e.relatedTarget)) setOpen(false);
          }}
          // A press on the list leaves the focus in the search box.
          onMouseDown={(e) => {
            if (e.target !== searchInputRef.current) e.preventDefault();
          }}
          // Escape closes only this list, not the form around it.
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            closeList();
          }}
          className="absolute right-0 left-0 z-30 mt-1.5 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-lg"
        >
          <div className="border-b border-gray-100 p-2">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-gray-400" />
              <input
                ref={searchInputRef}
                type="search"
                role="combobox"
                autoComplete="off"
                aria-expanded="true"
                aria-autocomplete="list"
                aria-controls={listboxId}
                aria-activedescendant={filtered[activeIndex] ? optionId(activeIndex) : undefined}
                value={query}
                aria-label="Search timezones"
                placeholder="Search city, region, or IANA ID (e.g. Kolkata, London, UTC+05:30)"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setActiveIndex((i) => Math.min(i + 1, Math.max(filtered.length - 1, 0)));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setActiveIndex((i) => Math.max(i - 1, 0));
                  } else if (e.key === 'Enter') {
                    e.preventDefault(); // never submits the form from here
                    if (filtered[activeIndex]) selectOption(filtered[activeIndex].id);
                  }
                }}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 py-1.5 pr-3 pl-8 text-sm text-gray-900 focus:border-brand-500 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <p
            role="status"
            className={filtered.length === 0 ? 'px-3 py-2 text-sm text-gray-500' : 'sr-only'}
          >
            {filtered.length === 0
              ? 'No matching time zones.'
              : `${String(filtered.length)} time zones`}
          </p>
          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-label="Time zones"
            className="max-h-60 overflow-y-auto py-1"
          >
            {filtered.map((opt, idx) => {
              const isSelected = opt.id === value;
              const isActive = idx === activeIndex;
              return (
                <li
                  key={opt.id}
                  id={optionId(idx)}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => {
                    setActiveIndex(idx);
                  }}
                  onClick={() => {
                    selectOption(opt.id);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm ${
                    isActive
                      ? 'bg-brand-50 text-brand-900'
                      : isSelected
                        ? 'bg-gray-50 font-medium text-gray-900'
                        : 'text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{opt.label}</span>{' '}
                    <span className="text-xs text-gray-500">{opt.id}</span>
                  </span>
                  <span className="shrink-0 text-xs font-medium text-gray-500 tabular-nums">
                    {opt.offset}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <p id={hintId} className="mt-1 text-xs text-gray-500">
        Determines reporting period boundaries, business dates, and SLA working-hour calculations.
      </p>
      {error && (
        <p id={errorId} className="mt-1 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
