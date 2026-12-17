import { useCallback, useId, useRef, useState } from 'react';
import {
  daysBetween,
  dateKey,
  formatRangeShort,
  isDateKey,
  MAX_RANGE_DAYS,
} from '../../lib/dateRange';
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from '../icons';
import { Button } from './Button';
import { useDismiss } from './useDismiss';

export interface DateRange {
  from: string;
  to: string;
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const monthTitle = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' });
const dayLabel = new Intl.DateTimeFormat('en-IN', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

function monthStart(key: string): Date {
  return new Date(`${key.slice(0, 7)}-01T00:00:00`);
}

function Month({
  month,
  from,
  to,
  today,
  onPick,
}: {
  month: Date;
  from: string | null;
  to: string | null;
  today: string;
  onPick: (key: string) => void;
}) {
  const first = new Date(month);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d += 1) {
    cells.push(dateKey(new Date(month.getFullYear(), month.getMonth(), d)));
  }
  return (
    <div className="w-[17rem]">
      <p className="mb-2 text-center text-sm font-semibold text-gray-900">
        {monthTitle.format(month)}
      </p>
      <div className="grid grid-cols-7 text-center text-xs text-gray-500" aria-hidden="true">
        {WEEKDAYS.map((w) => (
          <span key={w} className="py-1">
            {w}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-y-0.5">
        {cells.map((key, i) => {
          if (key === null) return <span key={`blank-${String(i)}`} />;
          const end = key === from || key === to;
          const inside = from !== null && to !== null && key > from && key < to;
          const future = key > today;
          return (
            <button
              key={key}
              type="button"
              disabled={future}
              aria-label={dayLabel.format(new Date(`${key}T00:00:00`))}
              aria-pressed={end || inside}
              onClick={() => {
                onPick(key);
              }}
              className={`h-9 text-sm tabular-nums transition-colors disabled:cursor-not-allowed disabled:text-gray-300 ${
                end
                  ? 'rounded-lg bg-brand-600 font-semibold text-white'
                  : inside
                    ? 'bg-brand-50 text-brand-800'
                    : 'rounded-lg text-gray-800 hover:bg-gray-100'
              } ${key === today && !end ? 'font-bold text-brand-700 underline underline-offset-4' : ''}`}
            >
              {Number(key.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * A date-range field: the whole field opens a calendar popover. Pick the first day, then the
 * last; Apply commits. Days are calendar days ("YYYY-MM-DD").
 */
export function DateRangePicker({
  value,
  onChange,
  label,
  placeholder = 'Any date',
  onClear,
  align = 'right',
  hideLabel = false,
  segment,
}: {
  value: DateRange | null;
  onChange: (range: DateRange) => void;
  label: string;
  placeholder?: string;
  onClear?: () => void;
  align?: 'left' | 'right';
  hideLabel?: boolean;
  /** Render the trigger as a segment of a SegmentedControl ("Custom"), pressed when active. */
  segment?: { pressed: boolean; text: string };
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ from: string | null; to: string | null }>({
    from: null,
    to: null,
  });
  const [month, setMonth] = useState(() => monthStart(dateKey(new Date())));
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popId = useId();
  const labelId = useId();
  const today = dateKey(new Date());

  const close = useCallback(() => {
    setOpen(false);
    trigger.current?.focus();
  }, []);
  useDismiss(open, root, close);

  const openPicker = () => {
    setDraft(value ? { ...value } : { from: null, to: null });
    // Show the month that holds the end of the range (two months on wider screens).
    const anchor = value?.to ?? today;
    const m = monthStart(anchor);
    m.setMonth(m.getMonth() - 1);
    setMonth(m);
    setError(null);
    setOpen(true);
  };

  const pick = (key: string) => {
    setError(null);
    setDraft((d) => {
      if (d.from === null || d.to !== null) return { from: key, to: null };
      return key < d.from ? { from: key, to: d.from } : { from: d.from, to: key };
    });
  };

  const apply = () => {
    const from = draft.from;
    const to = draft.to ?? draft.from;
    if (!isDateKey(from) || !isDateKey(to)) {
      setError('Pick the first and the last day.');
      return;
    }
    if (daysBetween(from, to) > MAX_RANGE_DAYS) {
      setError('Pick a range of at most a year.');
      return;
    }
    onChange({ from, to });
    close();
  };

  const second = new Date(month);
  second.setMonth(second.getMonth() + 1);
  const shift = (n: number) => {
    setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));
  };

  return (
    <div ref={root} className={segment ? 'flex' : 'relative'}>
      <span
        id={labelId}
        className={
          hideLabel || segment ? 'sr-only' : 'mb-1 block text-sm font-medium text-gray-700'
        }
      >
        {label}
      </span>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        aria-labelledby={`${labelId} ${labelId}-value`}
        {...(segment ? { 'aria-pressed': segment.pressed } : {})}
        onClick={() => {
          if (open) close();
          else openPicker();
        }}
        className={
          segment
            ? `inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-semibold whitespace-nowrap transition-colors ${
                segment.pressed
                  ? 'bg-brand-600 text-white'
                  : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
              }`
            : 'flex min-h-10 w-full items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 text-left text-sm text-gray-900 hover:border-gray-400'
        }
      >
        <CalendarIcon className={segment ? 'size-4' : 'size-4 text-gray-500'} />
        <span
          id={`${labelId}-value`}
          className={`truncate tabular-nums ${segment ? '' : 'flex-1'} ${value || segment ? '' : 'text-gray-500'}`}
        >
          {segment ? segment.text : value ? formatRangeShort(value) : placeholder}
        </span>
      </button>
      {open && (
        <div
          id={popId}
          role="dialog"
          aria-label={`${label}: pick dates`}
          className={`absolute top-full z-30 mt-2 animate-pop-in rounded-xl border border-gray-200 bg-white p-4 shadow-overlay ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          <div className="mb-3 grid grid-cols-2 gap-2 text-sm">
            {(['from', 'to'] as const).map((end) => (
              <div key={end} className="rounded-lg border border-gray-200 px-3 py-1.5">
                <span className="block text-xs text-gray-500">
                  {end === 'from' ? 'From' : 'To'}
                </span>
                <span className="font-semibold tabular-nums">
                  {draft[end] ? formatRangeShort({ from: draft[end], to: draft[end] }) : '—'}
                </span>
              </div>
            ))}
          </div>
          <div className="relative flex gap-6">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => {
                shift(-1);
              }}
              className="absolute top-0 left-0 rounded-md p-1 text-gray-600 hover:bg-gray-100"
            >
              <ChevronLeftIcon className="size-4" />
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => {
                shift(1);
              }}
              className="absolute top-0 right-0 rounded-md p-1 text-gray-600 hover:bg-gray-100"
            >
              <ChevronRightIcon className="size-4" />
            </button>
            <div className="hidden sm:block">
              <Month month={month} from={draft.from} to={draft.to} today={today} onPick={pick} />
            </div>
            <Month month={second} from={draft.from} to={draft.to} today={today} onPick={pick} />
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-status-lost-text">
              {error}
            </p>
          )}
          <div className="mt-4 flex items-center justify-end gap-2 border-t border-gray-100 pt-3">
            {onClear && value && (
              <Button
                variant="ghost"
                size="sm"
                className="mr-auto"
                onClick={() => {
                  onClear();
                  close();
                }}
              >
                Clear
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={close}>
              Cancel
            </Button>
            <Button size="sm" onClick={apply}>
              Apply
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
