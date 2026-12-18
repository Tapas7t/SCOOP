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

describe('Account menu and Log out', () => {
  it('shows who you are, links to your profile sections, and Log out asks first', async () => {
    const { user, auth } = renderAdmin();
    const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
    const trigger = within(sidebar).getByRole('button', { name: 'Account: Asha Admin' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);
    const menu = within(sidebar).getByRole('menu', { name: 'Account' });
    expect(within(menu).getByText('admin@acme-realty.example')).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'My profile' })).toHaveFocus();
    expect(within(menu).getByRole('menuitem', { name: 'My profile' })).toHaveAttribute(
      'href',
      '/admin/profile',
    );
    expect(within(menu).getByRole('menuitem', { name: 'Account & security' })).toHaveAttribute(
      'href',
      '/admin/profile#security',
    );
    expect(
      within(menu).getByRole('menuitem', { name: 'Notification preferences' }),
    ).toHaveAttribute('href', '/admin/profile#notifications');
    // Settings is already in the sidebar, so the menu doesn't repeat it.
    expect(within(menu).queryByRole('menuitem', { name: /settings/i })).not.toBeInTheDocument();

    // Arrow keys move through the items; Escape closes and returns to the button.
    await user.keyboard('{ArrowUp}');
    expect(within(menu).getByRole('menuitem', { name: 'Log out' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Log out of Scoop?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(auth.logout).not.toHaveBeenCalled();

    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));
    await user.click(
      within(screen.getByRole('alertdialog', { name: 'Log out of Scoop?' })).getByRole('button', {
        name: 'Log out',
      }),
    );
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });

  it('gives agents the same menu', async () => {
    const { user, auth } = renderPage({
      ui: <AgentLayout />,
      path: '/agent',
      url: '/agent',
      role: 'agent',
      handler: noNotifications,
    });
    await user.click(screen.getByRole('button', { name: 'Account: Rahul Agent' }));
    expect(screen.getByRole('menuitem', { name: 'Account & security' })).toHaveAttribute(
      'href',
      '/agent/profile#security',
    );
    expect(screen.queryByRole('menuitem', { name: 'Workspace settings' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Log out of Scoop?' });
    // On <body>, not inside the blurred top bar, which would pin it to the top of the screen.
    expect(dialog.closest('header')).toBeNull();
    expect(auth.logout).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Log out' }));
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });
});
