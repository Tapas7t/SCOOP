import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { BackLink } from '../components/ui/BackLink';
import { backTarget, recordVisit } from './backNav';

/** The Back button above every signed-in page (none on the home pages). It also records each
 *  page visit, so Back returns to where you came from, filters included. */
export function SectionBack({ className = '' }: { className?: string }) {
  const { pathname, search } = useLocation();
  useEffect(() => {
    recordVisit(pathname, search);
  }, [pathname, search]);
  const target = backTarget(pathname);
  if (!target) return null;
  return (
    <nav aria-label="Back" className={className}>
      <BackLink to={target.to} label={`Back to ${target.label}`} />
    </nav>
  );
}
