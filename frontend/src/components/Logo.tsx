// Brand images (frontend/public/brand). Height is set; width follows the aspect ratio.
const SRC = {
  stacked: { src: '/brand/scoop-logo.png', ratio: 1010 / 1086 },
  horizontal: { src: '/brand/scoop-logo-horizontal.png', ratio: 1471 / 395 },
  mark: { src: '/brand/scoop-mark.png', ratio: 1 },
} as const;

export function Logo({
  variant = 'horizontal',
  height = 28,
  className = '',
  decorative = false,
}: {
  variant?: keyof typeof SRC;
  height?: number;
  className?: string;
  /** True when a visible "Scoop" label sits next to it. */
  decorative?: boolean;
}) {
  const { src, ratio } = SRC[variant];
  return (
    <img
      src={src}
      alt={decorative ? '' : 'Scoop'}
      height={height}
      width={Math.round(height * ratio)}
      style={{ height, width: 'auto' }}
      className={`shrink-0 select-none ${className}`}
      draggable={false}
    />
  );
}
