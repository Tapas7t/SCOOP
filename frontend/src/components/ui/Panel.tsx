import type { ReactNode } from 'react';

/**
 * The page's building block: white, 12 px corners, 1 px border. One rhythm everywhere: 24 px
 * padding, header (16/600 title, 14 px muted subtitle 4 px below) then 16 px to the content.
 * bodyClassName replaces the body's padding, e.g. "" for an edge-to-edge table; the 16 px gap
 * below the header stays. Never put another bordered box inside: use dividers instead.
 */
export function Panel({
  title,
  description,
  actions,
  children,
  className = '',
  bodyClassName,
  as: Tag = 'section',
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  as?: 'section' | 'div';
}) {
  const hasHeader = Boolean(title ?? actions);
  const body = bodyClassName ?? (hasHeader ? 'px-6 pb-6' : 'p-6');
  return (
    <Tag className={`rounded-xl border border-gray-200 bg-white shadow-panel ${className}`}>
      {hasHeader && (
        <div className="flex flex-wrap items-start justify-between gap-3 px-6 pt-6">
          <div className="min-w-0">
            {title && <h2 className="text-base font-semibold text-gray-900">{title}</h2>}
            {description && <p className="mt-1 text-sm text-gray-500">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={`${hasHeader ? 'pt-4' : ''} ${body}`}>{children}</div>
    </Tag>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight text-gray-900">{title}</h1>
        {description && <p className="mt-1 text-sm text-gray-600">{description}</p>}
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
