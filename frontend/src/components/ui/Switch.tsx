/** An on/off switch with a visible label (role="switch"). On phones its tap area is 44 px high (::before). */
export function Switch({
  checked,
  onChange,
  labelledBy,
  disabled = false,
  tone = 'brand',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  labelledBy: string;
  disabled?: boolean;
  tone?: 'brand' | 'won';
}) {
  const on = tone === 'won' ? 'bg-status-won' : 'bg-brand-600';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => {
        onChange(!checked);
      }}
      className={`relative inline-flex h-7 w-12 shrink-0 max-md:before:absolute max-md:before:-inset-y-2 max-md:before:inset-x-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-60 motion-reduce:transition-none ${
        checked ? on : 'bg-gray-300'
      }`}
    >
      <span
        className={`inline-block size-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  );
}
