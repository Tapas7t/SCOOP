import type { ReactNode } from 'react';

/** Hover / keyboard-focus label to the right of an icon-only control (collapsed sidebar). */
export function Tooltip({
  label,
  children,
  show = true,
}: {
  label: string;
  children: ReactNode;
  show?: boolean;
}) {
  if (!show) return <>{children}</>;
  return (
    <span className="group/tip relative flex">
      {children}
      <span
        role="tooltip"
        className="pointer-events-none absolute top-1/2 left-full z-50 ml-3 -translate-y-1/2 rounded-md bg-gray-900 px-2 py-1 text-xs font-medium whitespace-nowrap text-white opacity-0 transition-opacity group-focus-within/tip:opacity-100 group-hover/tip:opacity-100"
      >
        {label}
      </span>
    </span>
  );
}
