import type { ReactNode } from 'react';

export function TableShell({
  children,
  minWidth = 720,
  label,
}: {
  children: ReactNode;
  minWidth?: number;
  label?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table aria-label={label} className="w-full text-left text-sm" style={{ minWidth }}>
        {children}
      </table>
    </div>
  );
}

// First and last cells sit 24 px in, lining up with panel headers.
export const TH =
  'px-4 py-2.5 text-xs font-semibold text-gray-500 whitespace-nowrap first:pl-6 last:pr-6';
export const TD = 'px-4 py-3 align-middle first:pl-6 last:pr-6';

/** A column header that sorts; `active` says which way it sorts now. */
export function SortableTh({
  label,
  active,
  onSort,
  align = 'left',
}: {
  label: string;
  active: 'asc' | 'desc' | null;
  onSort: () => void;
  align?: 'left' | 'right';
}) {
  return (
    <th
      scope="col"
      aria-sort={active === 'asc' ? 'ascending' : active === 'desc' ? 'descending' : 'none'}
      className={`${TH} ${align === 'right' ? 'text-right' : ''}`}
    >
      <button
        type="button"
        onClick={onSort}
        className={`-mx-1 inline-flex items-center gap-1 rounded px-1 hover:text-gray-900 ${active ? 'text-gray-900' : ''}`}
      >
        {label}
        <svg viewBox="0 0 12 12" aria-hidden="true" className="size-3">
          <path d="M6 2 3 5h6z" className={active === 'asc' ? 'fill-brand-600' : 'fill-gray-300'} />
          <path
            d="M6 10 3 7h6z"
            className={active === 'desc' ? 'fill-brand-600' : 'fill-gray-300'}
          />
        </svg>
      </button>
    </th>
  );
}
