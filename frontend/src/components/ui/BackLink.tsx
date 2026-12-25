import { Link } from 'react-router';
import { ArrowLeftIcon } from '../icons';

const CLASS =
  'group inline-flex min-h-9 max-md:min-h-11 items-center gap-2 rounded-full border border-gray-200 bg-white py-1 pr-3.5 pl-1 text-sm font-medium text-gray-700 shadow-xs transition-colors hover:border-brand-200 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600';

function Inner({ label }: { label: string }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="grid size-7 place-items-center rounded-full bg-gray-100 text-gray-600 transition group-hover:-translate-x-0.5 group-hover:bg-brand-50 group-hover:text-brand-700 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
      >
        <ArrowLeftIcon className="size-4" />
      </span>
      {label}
    </>
  );
}

/** The app's one back control: a pill with an arrow that nudges left on hover. Pass `to` for a
 *  link, or `onBack` for an action (e.g. browser history on the 404 page). */
export function BackLink({
  label,
  className = '',
  ...target
}: { label: string; className?: string } & ({ to: string } | { onBack: () => void })) {
  if ('to' in target) {
    return (
      <Link to={target.to} className={`${CLASS} ${className}`}>
        <Inner label={label} />
      </Link>
    );
  }
  return (
    <button type="button" onClick={target.onBack} className={`${CLASS} ${className}`}>
      <Inner label={label} />
    </button>
  );
}
