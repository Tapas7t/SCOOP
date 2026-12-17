import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../test/renderPage';
import { NotificationBell } from './NotificationBell';
import type { AppNotification } from './api';

const due: AppNotification = {
  id: 'n1',
  type: 'follow_up_due',
  title: 'Follow up with Aarav Sharma',
  body: 'Ask about the site visit',
  leadId: 'lead1',
  importId: null,
  readAt: null,
  createdAt: new Date().toISOString(),
};

describe('NotificationBell', () => {
  it('shows the unread count, opens the lead and marks all read', async () => {
    const { calls, user } = renderPage({
      ui: <NotificationBell />,
      path: '/agent',
      url: '/agent',
      role: 'agent',
      handler: (call) =>
        call.method === 'POST'
          ? ok({ updated: 1, unreadCount: 0 })
          : ok([due], {
              unreadCount: 1,
              pagination: { total: 1, page: 1, limit: 15, totalPages: 1 },
            }),
    });

    const bell = await screen.findByRole('button', { name: 'Notifications, 1 unread' });
    await user.click(bell);
    expect(screen.getByText('Ask about the site visit')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See all notifications' })).toHaveAttribute(
      'href',
      '/agent/notifications',
    );

    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')).toMatchObject({
        url: '/notifications/read',
        body: { all: true },
      });
    });

    await user.click(screen.getByRole('button', { name: /Follow up with Aarav Sharma/ }));
    expect(await screen.findByText('Elsewhere')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).toEqual({ ids: ['n1'] });
  });
});
