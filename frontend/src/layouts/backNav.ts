// Where each signed-in page's Back button goes. Every page names its possible parents; Back
// goes to the one visited most recently in this tab (with the filters it had then), or to the
// first parent. Parents never point "down", so Back can't bounce between two pages.
import { matchPath } from 'react-router';

interface PageRule {
  /** Parent route patterns; the first one is the fallback, so it must have no `:param`. */
  parents: string[];
}

const ADMIN_PAGES = [
  '/admin',
  '/admin/leads',
  '/admin/reports',
  '/admin/team',
  '/admin/team/:id',
  '/admin/imports',
  '/admin/settings',
  '/admin/profile',
];
const AGENT_PAGES = ['/agent', '/agent/follow-ups', '/agent/leads/:id', '/agent/profile'];

/** Checked in order; the first pattern that matches the current path wins. */
const RULES: [string, PageRule][] = [
  // Admin
  [
    '/admin/team/:id',
    { parents: ['/admin/team', '/admin/reports', '/admin', '/admin/notifications'] },
  ],
  // Number drill-downs land on Leads from the Dashboard, Reports, or an agent's page.
  [
    '/admin/leads',
    { parents: ['/admin', '/admin/reports', '/admin/team/:id', '/admin/notifications'] },
  ],
  ['/admin/reports', { parents: ['/admin'] }],
  ['/admin/team', { parents: ['/admin'] }],
  ['/admin/imports', { parents: ['/admin', '/admin/notifications'] }],
  ['/admin/settings', { parents: ['/admin'] }],
  ['/admin/profile', { parents: ['/admin'] }],
  ['/admin/notifications', { parents: ADMIN_PAGES }],
  // Agent
  ['/agent/leads/:id', { parents: ['/agent', '/agent/follow-ups', '/agent/notifications'] }],
  ['/agent/follow-ups', { parents: ['/agent'] }],
  ['/agent/profile', { parents: ['/agent'] }],
  ['/agent/notifications', { parents: AGENT_PAGES }],
];

const LABELS: [string, string][] = [
  ['/admin', 'Dashboard'],
  ['/admin/leads', 'Leads'],
  ['/admin/reports', 'Reports'],
  ['/admin/team', 'Team'],
  ['/admin/team/:id', 'Agent'],
  ['/admin/imports', 'Imports'],
  ['/admin/settings', 'Settings'],
  ['/admin/profile', 'Profile'],
  ['/admin/notifications', 'Notifications'],
  ['/agent', 'My leads'],
  ['/agent/follow-ups', 'Follow-ups'],
  ['/agent/leads/:id', 'Lead'],
  ['/agent/profile', 'Profile'],
  ['/agent/notifications', 'Notifications'],
];

const STORAGE_KEY = 'scoop.visits';
type Visits = Record<string, { url: string; at: number }>;

let visits: Visits = load();
let clock = 0;

function load(): Visits {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Visits) : {};
  } catch {
    return {};
  }
}

/** Remember the page just shown, with its filters. An open lead drawer is left out, so going
 *  back to Leads shows the list, not the drawer. */
export function recordVisit(pathname: string, search: string) {
  const params = new URLSearchParams(search);
  params.delete('lead');
  const query = params.toString();
  const latest = Math.max(0, ...Object.values(visits).map((v) => v.at));
  clock = Math.max(clock, latest) + 1;
  visits = { ...visits, [pathname]: { url: query ? `${pathname}?${query}` : pathname, at: clock } };
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(visits));
  } catch {
    // Storage blocked: Back still works for this page view, from memory.
  }
}

/** For tests. */
export function resetVisits() {
  visits = {};
  clock = 0;
}

function labelFor(pathname: string): string {
  return LABELS.find(([pattern]) => matchPath(pattern, pathname))?.[1] ?? 'Back';
}

/** Where Back goes from `pathname`, or null on a home page (or a page with no parent). */
export function backTarget(pathname: string): { to: string; label: string } | null {
  const rule = RULES.find(([pattern]) => matchPath(pattern, pathname))?.[1];
  if (!rule) return null;
  const fallback = rule.parents[0];
  if (fallback === undefined) return null;
  let best: { path: string; url: string; at: number } | null = null;
  for (const [path, visit] of Object.entries(visits)) {
    if (path === pathname) continue;
    if (!rule.parents.some((pattern) => matchPath(pattern, path))) continue;
    if (!best || visit.at > best.at) best = { path, ...visit };
  }
  const to = best?.url ?? visits[fallback]?.url ?? fallback;
  return { to, label: labelFor(best?.path ?? fallback) };
}
