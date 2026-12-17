// Initials avatar. The colour comes from the name, so a person looks the same everywhere.
const TONES = [
  'bg-brand-100 text-brand-800',
  'bg-status-contacted-soft text-status-contacted-text',
  'bg-status-qualified-soft text-status-qualified-text',
  'bg-status-won-soft text-status-won-text',
  'bg-accent-100 text-accent-800',
  'bg-gray-200 text-gray-700',
];

const SIZES = {
  xs: 'size-6 text-[10px]',
  sm: 'size-8 text-xs',
  md: 'size-10 text-sm',
  lg: 'size-14 text-xl',
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const last = parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}

function tone(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length] ?? TONES[0] ?? '';
}

export function Avatar({
  name,
  size = 'sm',
  className = '',
}: {
  name: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center rounded-full font-semibold ${SIZES[size]} ${tone(name)} ${className}`}
    >
      {initials(name)}
    </span>
  );
}
