import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../test/renderPage';
import { paginated } from '../leads/testData';
import { FollowUpSection } from './FollowUpSection';
import { makeFollowUp } from './testData';
import type { FollowUp } from './api';

function renderSection(existing: FollowUp[]) {
  return renderPage({
    ui: <FollowUpSection leadId="lead1" isOpenLead />,
    path: '/agent/leads/:id',
    url: '/agent/leads/lead1',
    role: 'agent',
    handler: (call) => {
      if (call.url === '/follow-ups') return paginated(existing);
      if (call.method === 'POST')
        return { status: 201, data: { success: true, data: makeFollowUp() } };
      return ok(makeFollowUp({ status: 'done' }));
    },
  });
}

describe('FollowUpSection', () => {
  it('schedules a follow-up from a quick pick', async () => {
    const { calls, user } = renderSection([]);
    await user.click(await screen.findByRole('button', { name: 'Schedule follow-up' }));
    expect(calls[0]).toMatchObject({
      url: '/follow-ups',
      params: { leadId: 'lead1', when: 'all' },
    });

    const dialog = await screen.findByRole('dialog', { name: 'Schedule a follow-up' });
    await user.click(within(dialog).getByRole('button', { name: 'In 3 days' }));
    await user.type(within(dialog).getByLabelText('Note (optional)'), 'Send brochure');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')).toBeDefined();
    });
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.url).toBe('/leads/lead1/follow-up');
    const body = post?.body as { dueAt: string; note: string };
    expect(body.note).toBe('Send brochure');
    const due = new Date(body.dueAt);
    expect(due.getHours()).toBe(10);
    expect(Math.round((due.getTime() - Date.now()) / 86_400_000)).toBeGreaterThanOrEqual(2);
  });

  it('shows an overdue follow-up and marks it done', async () => {
    const { calls, user } = renderSection([makeFollowUp({ overdue: true })]);
    expect(await screen.findByText(/Overdue ·/)).toBeInTheDocument();
    expect(screen.getByText('Ask about the site visit')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark done' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
        url: '/follow-ups/f1',
        body: { action: 'done' },
      });
    });
  });
});
