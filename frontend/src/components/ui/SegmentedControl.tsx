import type { ReactNode } from 'react';
import { PILL_TRACK, pillOption } from './pill';

export function SegmentedControl({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={PILL_TRACK}>
      {children}
    </div>
  );
}

export function Segment({
  pressed,
  onClick,
  children,
  ...rest
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
  'aria-haspopup'?: 'dialog';
  'aria-expanded'?: boolean;
  'aria-label'?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={pillOption(pressed)}
      {...rest}
    >
      {children}
    </button>
  );
}
