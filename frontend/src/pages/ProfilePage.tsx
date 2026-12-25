import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import {
  BuildingIcon,
  ClockIcon,
  ComputerIcon,
  DownloadIcon,
  EditIcon,
  KeyIcon,
  MailIcon,
  MobileIcon,
  PhoneIcon,
  UserIcon,
} from '../components/icons';
import { Alert } from '../components/ui/Alert';
import { Avatar } from '../components/ui/Avatar';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader, Panel } from '../components/ui/Panel';
import { Spinner } from '../components/ui/Spinner';
import { Switch } from '../components/ui/Switch';
import { TextField } from '../components/ui/TextField';
import { useToast } from '../components/ui/toastContext';
import { ChangePasswordForm } from '../features/auth/ChangePasswordForm';
import { useAuth } from '../features/auth/authContext';
import type { CurrentUser } from '../features/auth/types';
import {
  downloadMyData,
  emailMeResetLink,
  updateMyProfile,
  useSessions,
  useSignOutDevices,
} from '../features/profile/api';
import { describeDevice } from '../features/profile/device';
import { EmailPrefsPanel } from '../features/profile/EmailPrefsPanel';
import { setMyAvailability } from '../features/team/api';
import { LogoutButton } from '../layouts/LogoutButton';
import { toApiError } from '../lib/api/errors';
import { isValidPhone, PHONE_ERROR } from '../lib/phone';
import { formatDateTime, formatRelative } from '../lib/format';

interface Section {
  id: string;
  label: string;
}

function sectionsFor(role: CurrentUser['role']): Section[] {
  return [
    { id: 'details', label: 'Your details' },
    ...(role === 'agent' ? [{ id: 'availability', label: 'Availability' }] : []),
    { id: 'security', label: 'Account & security' },
    { id: 'notifications', label: 'Notifications' },
    { id: 'data', label: 'Your data' },
  ];
}

/** The signed-in person's own page, for admins and agents (/admin/profile, /agent/profile). */
export function ProfilePage() {
  const { state, logout } = useAuth();
  const { hash } = useLocation();

  // The highlighted section: the one in the URL (#security from the account menu or the side
  // nav), until you scroll; then the one you scrolled to.
  const [scrolled, setScrolled] = useState<{ hash: string; id: string } | null>(null);
  const hashNow = useRef(hash);
  const jumpedAt = useRef(0);

  useEffect(() => {
    hashNow.current = hash;
    if (!hash) return;
    jumpedAt.current = Date.now();
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [hash]);

  // The last section to reach the upper 40% of the screen, or the last one when the page can't
  // scroll further (short sections near the end). Ignores the scroll a jump itself causes.
  useEffect(() => {
    const onScroll = () => {
      if (Date.now() - jumpedAt.current < 500) return;
      const anchors = [...document.querySelectorAll<HTMLElement>('[data-profile-section]')];
      const page = document.documentElement;
      const atBottom =
        window.scrollY > 0 && window.scrollY + window.innerHeight >= page.scrollHeight - 2;
      const line = window.innerHeight * 0.4;
      const passed = anchors.filter((el) => el.getBoundingClientRect().top <= line);
      const el = atBottom ? anchors.at(-1) : (passed.at(-1) ?? anchors[0]);
      if (el) setScrolled({ hash: hashNow.current, id: el.id });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  if (state.status !== 'authenticated') return null;
  const { user } = state;
  const sections = sectionsFor(user.role);
  const current = scrolled?.hash === hash ? scrolled.id : hash.slice(1) || 'details';

  return (
    <div className="space-y-6">
      <PageHeader title="My profile" description="Your details, sign-ins and the emails you get." />
      <Identity user={user} />

      <div className="lg:grid lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-8">
        <nav aria-label="Profile sections" className="hidden lg:block">
          <ul className="sticky top-8 space-y-1">
            {sections.map((s) => (
              <li key={s.id}>
                <Link
                  to={{ hash: s.id }}
                  replace
                  aria-current={current === s.id ? 'location' : undefined}
                  className={`flex min-h-9 items-center rounded-lg px-3 text-sm font-semibold transition-colors duration-150 ${
                    current === s.id
                      ? 'bg-brand-50 text-brand-700'
                      : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                  }`}
                >
                  {s.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-6">
          <Anchor id="details">
            <Details user={user} />
          </Anchor>
          {user.role === 'agent' && (
            <Anchor id="availability">
              <Availability user={user} />
            </Anchor>
          )}
          <Anchor id="security">
            <Security user={user} />
          </Anchor>
          <Anchor id="notifications">
            <EmailPrefsPanel />
          </Anchor>
          <Anchor id="data">
            <YourData />
          </Anchor>
          <LogoutButton
            onLogout={logout}
            className="w-full justify-center border border-status-lost/25 bg-white sm:w-auto sm:px-5"
          />
        </div>
      </div>
    </div>
  );
}

function Anchor({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div id={id} data-profile-section className="scroll-mt-20 md:scroll-mt-8">
      {children}
    </div>
  );
}

function Identity({ user }: { user: CurrentUser }) {
  return (
    <Panel as="div" className="overflow-hidden" bodyClassName="">
      {/* Brand blue, with the orange accent line the sidebar uses for the current page. */}
      <div
        aria-hidden="true"
        className="h-20 border-b-4 border-accent-500 bg-brand-700 bg-[linear-gradient(115deg,var(--color-brand-800),var(--color-brand-600))]"
      />
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3 px-6 pb-6">
        <Avatar name={user.name} size="lg" className="-mt-7 size-20 text-2xl ring-4 ring-white" />
        <div className="min-w-0 flex-1 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-xl font-bold tracking-tight text-gray-900">{user.name}</p>
            <Badge tone={user.role === 'admin' ? 'blue' : 'slate'}>
              {user.role === 'admin' ? 'Admin' : 'Agent'}
            </Badge>
            {user.role === 'agent' && (
              <Badge tone={user.availability === 'available' ? 'green' : 'amber'}>
                {user.availability === 'available' ? 'Available' : 'Away'}
              </Badge>
            )}
          </div>
          <p className="mt-1 truncate text-sm text-gray-600">
            {user.email ?? user.phone} · {user.tenant.name}
          </p>
        </div>
      </div>
    </Panel>
  );
}

function Details({ user }: { user: CurrentUser }) {
  const [editing, setEditing] = useState(false);
  const rows: { label: string; value: ReactNode; icon: ReactNode }[] = [
    { label: 'Name', value: user.name, icon: <UserIcon /> },
    {
      label: 'Phone',
      value: user.phone ?? <span className="text-gray-500">Not added</span>,
      icon: <PhoneIcon />,
    },
    {
      label: 'Email',
      value: user.email ?? <span className="text-gray-500">Not added</span>,
      icon: <MailIcon />,
    },
    { label: 'Business', value: user.tenant.name, icon: <BuildingIcon /> },
    { label: 'Time zone', value: user.tenant.timezone, icon: <ClockIcon /> },
  ];
  return (
    <Panel
      title="Your details"
      description={
        editing
          ? 'Your email is how you sign in, so only an admin can change it.'
          : 'How your team and Scoop see you.'
      }
      actions={
        !editing && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setEditing(true);
            }}
          >
            <EditIcon className="size-4" />
            Edit
          </Button>
        )
      }
    >
      {editing ? (
        <DetailsForm
          user={user}
          onDone={() => {
            setEditing(false);
          }}
        />
      ) : (
        <dl className="divide-y divide-gray-100">
          {rows.map((r) => (
            <div key={r.label} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <span className="text-gray-400">{r.icon}</span>
              <dt className="w-24 shrink-0 text-sm text-gray-500">{r.label}</dt>
              <dd className="min-w-0 text-sm font-medium [overflow-wrap:anywhere] text-gray-900">
                {r.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}

function DetailsForm({ user, onDone }: { user: CurrentUser; onDone: () => void }) {
  const { reloadUser } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone ?? '');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; phone?: string; form?: string }>({});

  const save = async () => {
    const body: { name?: string; phone?: string | null } = {};
    if (name.trim() !== user.name) body.name = name.trim();
    const nextPhone = phone.trim() === '' ? null : phone.trim();
    if (nextPhone !== (user.phone ?? null)) body.phone = nextPhone;
    if (Object.keys(body).length === 0) {
      onDone();
      return;
    }
    if (body.phone && !isValidPhone(body.phone, user.tenant.country)) {
      setErrors({ phone: PHONE_ERROR });
      document.getElementById('profile-phone')?.focus();
      return;
    }
    setSaving(true);
    setErrors({});
    try {
      await updateMyProfile(body);
      await reloadUser();
      toast({ title: 'Your details are saved' });
      onDone();
    } catch (err) {
      const apiError = toApiError(err);
      const nameError = apiError.fields?.name?.[0];
      const phoneError = apiError.fields?.phone?.[0];
      setErrors({
        ...(nameError ? { name: nameError } : {}),
        ...(phoneError ? { phone: phoneError } : {}),
        ...(!nameError && !phoneError ? { form: apiError.message } : {}),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      noValidate
      className="space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Name"
          required
          maxLength={100}
          autoComplete="name"
          autoFocus
          value={name}
          error={errors.name}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        <TextField
          id="profile-phone"
          label="Phone"
          type="tel"
          inputMode="tel"
          maxLength={32}
          autoComplete="tel"
          value={phone}
          error={errors.phone}
          hint="Leave empty to remove it."
          onChange={(e) => {
            setPhone(e.target.value);
          }}
        />
      </div>
      {errors.form && <Alert tone="error">{errors.form}</Alert>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={saving} disabled={name.trim() === ''}>
          Save details
        </Button>
      </div>
    </form>
  );
}

function Availability({ user }: { user: CurrentUser }) {
  const { reloadUser } = useAuth();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const available = user.availability === 'available';
  const toggle = async () => {
    setSaving(true);
    setError(null);
    try {
      await setMyAvailability(available ? 'away' : 'available');
      await reloadUser();
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Panel title="Availability">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p id="availability-label" className="text-sm font-semibold text-gray-900">
            {available ? 'Available' : 'Away'}
          </p>
          <p className="text-sm text-gray-600">
            {available ? 'You receive new leads.' : 'You receive no new leads while away.'}
          </p>
        </div>
        <Switch
          checked={available}
          onChange={() => void toggle()}
          labelledBy="availability-label"
          disabled={saving}
          tone="won"
        />
      </div>
      {error && (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
    </Panel>
  );
}

function Security({ user }: { user: CurrentUser }) {
  // A demo account is shared by every visitor, so its sign-ins aren't theirs to see or end
  // (the API refuses them too). The list isn't shown or even requested there.
  const shared = user.tenant.demo === true;
  return (
    <Panel
      title="Account & security"
      description={shared ? 'Your password.' : "Your password and where you're signed in."}
    >
      <div className="divide-y divide-gray-100">
        <PasswordRow email={user.email} />
        {!shared && <Devices />}
      </div>
    </Panel>
  );
}

function PasswordRow({ email }: { email: string | null }) {
  const toast = useToast();
  const [changing, setChanging] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setSending(true);
    setError(null);
    if (email === null) return;
    try {
      setSent(await emailMeResetLink(email));
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="pb-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <KeyIcon className="mt-0.5 size-5 shrink-0 text-gray-400" />
          <div>
            <p className="text-sm font-semibold text-gray-900">Password</p>
            <p className="text-sm text-gray-600">
              Change it here, or get an email link if you've forgotten it.
            </p>
          </div>
        </div>
        {!changing && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setChanging(true);
              }}
            >
              Change password
            </Button>
            {email !== null && (
              <Button variant="ghost" size="sm" loading={sending} onClick={() => void send()}>
                Email me a reset link
              </Button>
            )}
          </div>
        )}
      </div>
      {changing && (
        <div className="mt-4 max-w-sm">
          <ChangePasswordForm
            onCancel={() => {
              setChanging(false);
            }}
            onDone={() => {
              setChanging(false);
              toast({ title: 'Password changed. Other devices are signed out.' });
            }}
          />
        </div>
      )}
      {sent && (
        <div className="mt-3">
          <Alert tone="success">{sent}</Alert>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
    </div>
  );
}

function Devices() {
  const sessions = useSessions();
  const signOut = useSignOutDevices();
  const others = sessions.data?.filter((s) => !s.current) ?? [];
  return (
    <div className="pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-gray-900">Signed-in devices</p>
          <p className="text-sm text-gray-600">Sign out anywhere you don't recognise.</p>
        </div>
        {others.length > 1 && (
          <Button
            variant="secondary"
            size="sm"
            loading={signOut.isPending}
            onClick={() => {
              signOut.mutate(others.map((s) => s.id));
            }}
          >
            Sign out all other devices
          </Button>
        )}
      </div>

      {sessions.isPending && (
        <div role="status" className="flex justify-center py-6 text-brand-600">
          <Spinner />
          <span className="sr-only">Loading devices</span>
        </div>
      )}
      {sessions.isError && (
        <div className="mt-3">
          <Alert tone="error">{toApiError(sessions.error).message}</Alert>
        </div>
      )}
      {signOut.isError && (
        <div className="mt-3">
          <Alert tone="error">{toApiError(signOut.error).message}</Alert>
        </div>
      )}

      {sessions.data && (
        <ul className="mt-3 divide-y divide-gray-100">
          {sessions.data.map((s) => {
            const device = describeDevice(s.userAgent);
            const Icon = device.mobile ? MobileIcon : ComputerIcon;
            return (
              <li key={s.id} className="flex items-center gap-3 py-3 last:pb-0">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-gray-100 text-gray-600">
                  <Icon className="size-[18px]" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900">
                    {device.label}
                    {s.current && <Badge tone="green">This device</Badge>}
                  </p>
                  <p className="truncate text-xs text-gray-500">
                    {s.current ? (
                      'Active now'
                    ) : (
                      <time dateTime={s.lastUsedAt} title={formatDateTime(s.lastUsedAt)}>
                        Last active {formatRelative(s.lastUsedAt)}
                      </time>
                    )}
                    {s.ip && <> · {s.ip.replace(/^::ffff:/, '')}</>}
                  </p>
                </div>
                {!s.current && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Sign out ${device.label}`}
                    disabled={signOut.isPending}
                    onClick={() => {
                      signOut.mutate([s.id]);
                    }}
                  >
                    Sign out
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function YourData() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      await downloadMyData();
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title="Your data"
      description="A copy of your profile, settings, sign-ins and alerts as a file. Leads belong to your business, so they aren't included."
    >
      <Button variant="secondary" size="sm" loading={busy} onClick={() => void download()}>
        <DownloadIcon className="size-4" />
        Download my data
      </Button>
      {error && (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
    </Panel>
  );
}
