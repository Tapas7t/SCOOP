import { type ComponentType, useRef } from 'react';
import { PILL_TRACK, pillOption } from './pill';

/** Pill tabs with arrow-key movement. The caller renders the panel. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  /** shortLabel: shown on phones; the full label stays the tab's accessible name. */
  tabs: {
    id: T;
    label: string;
    shortLabel?: string;
    count?: number | undefined;
    /** Decorative; the label stays visible. */
    icon?: ComponentType<{ className?: string }>;
  }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (index: number) => {
    const next = (index + tabs.length) % tabs.length;
    const tab = tabs[next];
    if (!tab) return;
    onChange(tab.id);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className={PILL_TRACK}>
      {tabs.map((t, i) => {
        const selected = t.id === value;
        const TabIcon = t.icon;
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={t.shortLabel ? t.label : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              onChange(t.id);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') move(i + 1);
              if (e.key === 'ArrowLeft') move(i - 1);
            }}
            className={pillOption(selected)}
          >
            {TabIcon && <TabIcon className="hidden size-4 shrink-0 sm:block" />}
            {t.shortLabel ? (
              <>
                <span className="sm:hidden">{t.shortLabel}</span>
                <span className="hidden sm:inline">{t.label}</span>
              </>
            ) : (
              t.label
            )}
            {t.count !== undefined && (
              <span
                className={`rounded-full px-1.5 text-xs tabular-nums ${selected ? 'bg-white/20' : 'bg-gray-100 text-gray-600'}`}
              >
                {t.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
