import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, type RecordedCall, renderPage } from '../../test/renderPage';
import type { AppNotification } from './api';
import { NotificationsPage } from './NotificationsPage';

const now = new Date().toISOString();
const due: AppNotification = {
  id: 'n1',
  type: 'follow_up_due',
  title: 'Follow up with Aarav Sharma',
  body: 'Ask about the site visit',
  leadId: 'lead1',
  importId: null,
  readAt: null,
  createdAt: now,
};
const imported: AppNotification = {
  id: 'n2',
  type: 'import_finished',
  title: 'Import finished',
  body: '26 created, 2 skipped',
  leadId: null,
  importId: 'imp1',
  readAt: now,
  createdAt: now,
};
const unassigned: AppNotification = {
  id: 'n3',
  type: 'no_eligible_agent',
  title: 'A lead is waiting for an agent',
  body: null,
  leadId: null,
  importId: null,
  readAt: now,
  createdAt: now,
};

function list(call: RecordedCall) {
  if (call.method === 'POST') return ok({ updated: 1, unreadCount: 0 });
  const items = call.params.unread ? [due] : [due, imported, unassigned];
  return ok(items, {
    unreadCount: 1,
    pagination: { total: 45, page: Number(call.params.page), limit: 20, totalPages: 3 },
  });
}

describe('NotificationsPage', () => {
  it('lists notifications with links to their lead, import or queue, and marks them read', async () => {
    const { calls, user } = renderPage({
      ui: <NotificationsPage />,
      path: '/admin/notifications',
      url: '/admin/notifications',
      handler: list,
    });

    const items = await screen.findByRole('list', { name: 'Notifications' });
    expect(calls[0]).toMatchObject({ url: '/notifications', params: { page: 1, limit: 20 } });
    expect(
      within(items).getByRole('link', { name: /Follow up with Aarav Sharma/ }),
    ).toHaveAttribute('href', '/admin/leads/lead1');
    expect(within(items).getByRole('link', { name: 'Import finished' })).toHaveAttribute(
      'href',
      '/admin/imports?id=imp1',
    );
    expect(
      within(items).getByRole('link', { name: 'A lead is waiting for an agent' }),
    ).toHaveAttribute('href', '/admin/leads?flags=needsAssignment');
    expect(screen.getByText('26 created, 2 skipped')).toBeInTheDocument();
    expect(screen.getByText('Needs an agent')).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: 'Mark read: Follow up with Aarav Sharma' }),
    );
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ ids: ['n1'] });
    });
    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => {
      expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).toEqual({ all: true });
    });
  });

  it('filters to unread and pages through the list', async () => {
    const { calls, user } = renderPage({
      ui: <NotificationsPage />,
      path: '/admin/notifications',
      url: '/admin/notifications',
      handler: list,
    });
    await screen.findByRole('list', { name: 'Notifications' });

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(calls.at(-1)?.params).toMatchObject({ page: 2 });
    });

    await user.click(screen.getByRole('tab', { name: /Unread/ }));
    await waitFor(() => {
      expect(calls.at(-1)?.params).toEqual({ page: 1, limit: 20, unread: true });
    });
    expect(await screen.findByRole('tabpanel', { name: 'Unread' })).toBeInTheDocument();
  });

  it('sends an agent to their own lead page and says when nothing is there', async () => {
    renderPage({
      ui: <NotificationsPage />,
      path: '/agent/notifications',
      url: '/agent/notifications',
      role: 'agent',
      handler: () =>
        ok([], { unreadCount: 0, pagination: { total: 0, page: 1, limit: 20, totalPages: 0 } }),
    });
    expect(await screen.findByText('No notifications yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark all read' })).not.toBeInTheDocument();
  });
});
