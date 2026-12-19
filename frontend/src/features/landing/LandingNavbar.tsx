import { Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Logo } from '../../components/Logo';

const NAV_LINKS = [
  { id: 'problem', label: 'OVERVIEW' },
  { id: 'roles', label: 'ROLES' },
  { id: 'workflow', label: 'WORKFLOW' },
  { id: 'faq', label: 'FAQ' },
] as const;

interface LandingNavbarProps {
  onNavigateSection: (id: string) => void;
}

export function LandingNavbar({ onNavigateSection }: LandingNavbarProps) {
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 48);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  const handleNav = (id: string) => {
    setMobileMenuOpen(false);
    onNavigateSection(id);
  };

  return (
    <header
      data-scrolled={scrolled ? 'true' : undefined}
      className="scoop-nav fixed inset-x-0 top-0 z-40 px-4 pt-3 sm:px-6"
    >
      <div className="scoop-nav-shell mx-auto flex max-w-6xl items-center justify-between rounded-full border border-transparent px-4 py-2.5 sm:px-5">
        <Link to="/" className="flex items-center focus-visible:outline-[#2240AE]">
          <Logo variant="horizontal" height={26} />
        </Link>

        <nav aria-label="Primary" className="hidden items-center gap-5 lg:flex">
          {NAV_LINKS.map((item, idx) => (
            <div key={item.id} className="flex items-center gap-5">
              {idx > 0 && <span className="h-3 w-px bg-[#14264B]/15" aria-hidden="true" />}
              <button
                type="button"
                onClick={() => {
                  handleNav(item.id);
                }}
                className="text-[11px] font-medium tracking-[0.14em] text-[#64728A] transition-colors hover:text-[#14264B]"
              >
                {item.label}
              </button>
            </div>
          ))}
        </nav>

        <div className="hidden items-center gap-2.5 lg:flex">
          <Link
            to="/login"
            className="scoop-chamfer border border-[#14264B]/25 bg-white px-4 py-2 text-[11px] font-semibold tracking-[0.1em] text-[#14264B] uppercase transition-colors hover:border-[#2240AE] hover:text-[#2240AE]"
          >
            Sign in
          </Link>
          <Link
            to="/signup"
            className="scoop-chamfer scoop-lift bg-[#14264B] px-4 py-2 text-[11px] font-semibold tracking-[0.1em] text-white uppercase hover:bg-[#2240AE]"
          >
            Create workspace
          </Link>
        </div>

        <button
          type="button"
          aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileMenuOpen}
          onClick={() => {
            setMobileMenuOpen((o) => !o);
          }}
          className="inline-flex size-10 items-center justify-center rounded-full border border-[#14264B]/15 bg-white text-[#14264B] lg:hidden"
        >
          {mobileMenuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>

      {mobileMenuOpen && (
        <div className="mx-auto mt-2 max-w-6xl rounded-2xl border border-[#14264B]/15 bg-white p-4 shadow-xl lg:hidden">
          <div className="flex flex-col gap-1">
            {NAV_LINKS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  handleNav(item.id);
                }}
                className="rounded-xl px-3 py-2.5 text-left text-xs font-semibold tracking-[0.12em] text-[#18243A] hover:bg-[#DCE8FA]/60"
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 border-t border-gray-100 pt-4">
            <Link
              to="/login"
              className="scoop-chamfer border border-[#14264B]/20 px-4 py-2.5 text-center text-xs font-semibold tracking-wider text-[#14264B] uppercase"
            >
              Sign in
            </Link>
            <Link
              to="/signup"
              className="scoop-chamfer bg-[#14264B] px-4 py-2.5 text-center text-xs font-semibold tracking-wider text-white uppercase"
            >
              Create workspace
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
