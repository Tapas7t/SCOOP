import {
  type ComponentType,
  type KeyboardEvent,
  type SVGProps,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router';
import {
  BellIcon,
  ChevronsUpDownIcon,
  LogoutIcon,
  ShieldIcon,
  UserIcon,
} from '../components/icons';
import { Avatar } from '../components/ui/Avatar';
import { Badge } from '../components/ui/Badge';
import { Tooltip } from '../components/ui/Tooltip';
import { useDismiss } from '../components/ui/useDismiss';
import { useAuth } from '../features/auth/authContext';
import { LOGOUT_CLASSES, LogoutDialog } from './LogoutButton';

type Placement = 'up' | 'right' | 'down';

const PLACEMENT: Record<Placement, string> = {
  // Above the sidebar's account row.
  up: 'bottom-full left-0 mb-2',
  // Beside the collapsed sidebar.
  right: 'bottom-0 left-full ml-3',
  // Under the agent's top-bar avatar.
  down: 'top-full right-0 mt-2',
};

interface Item {
  label: string;
  to: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
}

function itemsFor(role: 'admin' | 'agent'): Item[] {
  const base = role === 'admin' ? '/admin' : '/agent';
  return [
    { label: 'My profile', to: `${base}/profile`, icon: UserIcon },
    { label: 'Account & security', to: `${base}/profile#security`, icon: ShieldIcon },
    { label: 'Notification preferences', to: `${base}/profile#notifications`, icon: BellIcon },
  ];
}

/**
 * The signed-in person's menu: who they are, their profile sections and a red Log out. `row` is the sidebar's account row; `avatar` the top-bar button.
 */
export function AccountMenu({
  trigger,
  placement,
}: {
  trigger: 'row' | 'avatar';
  placement: Placement;
}) {
  const { state, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
  }, []);
  useDismiss(open, root, close);

  // Focus the first item on open, as menus do.
  useEffect(() => {
    if (open)
      menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [open]);

  if (state.status !== 'authenticated') return null;
  const user = state.user;
  const roleLabel = user.role === 'admin' ? 'Admin' : 'Agent';

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Escape') button.current?.focus();
    else if (e.key === 'Tab') close();
  };

  const itemClass =
    'flex min-h-10 max-md:min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium text-gray-700 transition-colors duration-150 hover:bg-gray-100 hover:text-gray-900 focus-visible:bg-gray-100 focus-visible:outline-none';

  const collapsed = placement === 'right';
  return (
    <div ref={root} className="relative">
      {trigger === 'row' ? (
        <Tooltip label={`${user.name}, ${user.tenant.name}`} show={collapsed}>
          <button
            ref={button}
            type="button"
            aria-label={`Account: ${user.name}`}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => {
              setOpen((o) => !o);
            }}
            className={`flex w-full cursor-pointer items-center gap-3 rounded-lg p-1.5 text-left transition-colors duration-150 hover:bg-gray-100 ${
              open ? 'bg-gray-100' : ''
            } ${collapsed ? 'justify-center' : ''}`}
          >
            <Avatar name={user.name} size="md" />
            {!collapsed && (
              <>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block truncate font-semibold text-gray-900">{user.name}</span>
                  <span className="block truncate text-xs text-gray-500">
                    {roleLabel} · {user.tenant.name}
                  </span>
                </span>
                <ChevronsUpDownIcon className="size-4 shrink-0 text-gray-400" />
              </>
            )}
          </button>
        </Tooltip>
      ) : (
        <button
          ref={button}
          type="button"
          aria-label={`Account: ${user.name}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => {
            setOpen((o) => !o);
          }}
          className="cursor-pointer rounded-full p-1 max-md:p-1.5 hover:bg-gray-100"
        >
          <Avatar name={user.name} size="sm" />
        </button>
      )}

      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label="Account"
          onKeyDown={onMenuKey}
          className={`absolute z-40 w-[19rem] max-w-[calc(100vw-2rem)] animate-pop-in rounded-xl border border-gray-200 bg-white p-2 shadow-overlay ${PLACEMENT[placement]}`}
        >
          <div className="flex items-center gap-3 px-2 pt-1 pb-3">
            <Avatar name={user.name} size="md" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-gray-900">{user.name}</p>
              <p className="truncate text-xs text-gray-500">{user.email ?? user.phone}</p>
            </div>
            <Badge tone={user.role === 'admin' ? 'blue' : 'slate'}>{roleLabel}</Badge>
          </div>
          <div className="-mx-2 mb-1 border-t border-gray-100" />
          {itemsFor(user.role).map(({ label, to, icon: Icon }) => (
            <Link key={label} role="menuitem" to={to} onClick={close} className={itemClass}>
              <Icon className="size-[18px] shrink-0 text-gray-500" />
              {label}
            </Link>
          ))}
          <div className="-mx-2 my-1 border-t border-gray-100" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setConfirming(true);
            }}
            className={`w-full ${LOGOUT_CLASSES} focus-visible:bg-status-lost-soft`}
          >
            <LogoutIcon className="size-[18px] shrink-0" />
            Log out
          </button>
        </div>
      )}

      <LogoutDialog
        open={confirming}
        onLogout={logout}
        onClose={() => {
          setConfirming(false);
        }}
      />
    </div>
  );
}
