import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ok, renderPage } from '../test/renderPage';
import { AdminLayout } from './AdminLayout';
import { AgentLayout } from './AgentLayout';
import { SIDEBAR_KEY } from './sidebarPreference';

const noNotifications = () =>
  ok([], { unreadCount: 0, pagination: { total: 0, page: 1, limit: 15, totalPages: 0 } });

function renderAdmin() {
  return renderPage({
    ui: <AdminLayout />,
    path: '/admin',
    url: '/admin',
    handler: noNotifications,
  });
}

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('Admin sidebar', () => {
  it('collapses and expands, and remembers the choice', async () => {
    const first = renderAdmin();
    const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
    expect(within(sidebar).getByText('Dashboard')).toBeInTheDocument();

    await first.user.click(within(sidebar).getByRole('button', { name: 'Collapse sidebar' }));
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBe('1');
    expect(within(sidebar).getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    // Collapsed: icons only, the names stay available to screen readers and as tooltips.
    expect(within(sidebar).getByRole('link', { name: 'Dashboard' })).toBeInTheDocument();
  });

  it('starts collapsed when that was the last choice', () => {
    window.localStorage.setItem(SIDEBAR_KEY, '1');
    renderAdmin();
    const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
    expect(within(sidebar).getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
  });

  it('toggles with Ctrl+B and Cmd+B', () => {
    renderAdmin();
    const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
    fireEvent.keyDown(document, { key: 'b', ctrlKey: true });
    expect(within(sidebar).getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBe('1');
    fireEvent.keyDown(document, { key: 'b', metaKey: true });
    expect(within(sidebar).getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument();
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBe('0');
  });

  it('still works when storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const { user } = renderAdmin();
    const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
    await user.click(within(sidebar).getByRole('button', { name: 'Collapse sidebar' }));
    expect(within(sidebar).getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
  });
});

describe('Log out', () => {
  it('asks to confirm, and Cancel keeps the session', async () => {
    const { user, auth } = renderAdmin();
    const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
    expect(within(sidebar).getByText('Asha Admin')).toBeInTheDocument();

    await user.click(within(sidebar).getByRole('button', { name: 'Log out' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Log out of Scoop?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(auth.logout).not.toHaveBeenCalled();

    await user.click(within(sidebar).getByRole('button', { name: 'Log out' }));
    await user.click(
      within(screen.getByRole('alertdialog', { name: 'Log out of Scoop?' })).getByRole('button', {
        name: 'Log out',
      }),
    );
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });

  it('confirms on the agent layout too', async () => {
    const { user, auth } = renderPage({
      ui: <AgentLayout />,
      path: '/agent',
      url: '/agent',
      role: 'agent',
      handler: noNotifications,
    });
    await user.click(screen.getByRole('button', { name: 'Account: Rahul Agent' }));
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Log out of Scoop?' });
    expect(auth.logout).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Log out' }));
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });
});
