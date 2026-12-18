import { screen, waitFor } from '@testing-library/react';
import { followUpLead, makeFollowUp } from '../../followUps/testData';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../../test/renderPage';
import { makeLead, paginated } from '../testData';
import { MyLeadsPage } from './MyLeadsPage';

const STATS = { callsToday: 7, followUpsDue: 3, wonThisMonth: 2, wonValueThisMonth: 1_250_000 };

describe('MyLeadsPage', () => {
  it('lists the agent leads per tab', async () => {
    const { calls, user } = renderPage({
      ui: <MyLeadsPage />,
      path: '/agent',
      url: '/agent',
      role: 'agent',
      handler: (call) =>
        call.url === '/reports/me'
          ? ok(STATS)
          : call.url === '/follow-ups'
            ? paginated([
                makeFollowUp({
                  id: 'f1',
                  overdue: true,
                  lead: { ...followUpLead, name: 'Late Lead' },
                }),
                makeFollowUp({ id: 'f2', dueAt: '2099-01-01T10:00:00.000Z' }),
              ])
            : paginated(
                call.params.status === 'won,lost'
                  ? [makeLead({ id: 'l2', name: 'Diya Patel', status: 'won' })]
                  : [makeLead()],
              ),
    });

    expect(await screen.findByText('Aarav Sharma')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Aarav Sharma/ })).toHaveAttribute(
      'href',
      '/agent/leads/lead1',
    );
    expect(calls.find((c) => c.url === '/leads')?.params).toMatchObject({
      status: 'new',
      page: 1,
    });

    // The agent's own stats card (REP-5).
    const stats = await screen.findByRole('region', { name: 'My stats' });
    expect(stats).toHaveTextContent("7Today's calls");
    expect(stats).toHaveTextContent('2Won this month₹12,500');
    expect(screen.getByRole('link', { name: '3 Follow-ups due' })).toHaveAttribute(
      'href',
      '/agent/follow-ups',
    );

    await user.click(screen.getByRole('tab', { name: 'Closed' }));
    expect(await screen.findByText('Diya Patel')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Follow-ups due' }));
    expect(await screen.findByText('Late Lead')).toBeInTheDocument();
    expect(calls.at(-1)).toMatchObject({ url: '/follow-ups', params: { when: 'today' } });
    expect(screen.getByText('2 due today · 1 overdue')).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Late Lead/ })).toHaveAttribute(
      'href',
      '/agent/leads/lead1',
    );
  });

  it('searches', async () => {
    const { calls, user } = renderPage({
      ui: <MyLeadsPage />,
      path: '/agent',
      url: '/agent?tab=open',
      role: 'agent',
      handler: (call) => (call.url === '/reports/me' ? ok(STATS) : paginated([])),
    });
    expect(await screen.findByText('No open leads')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Search my leads'), '98765');
    await waitFor(() => {
      expect(calls.at(-1)?.params).toMatchObject({
        search: '98765',
        status: 'new,contacted,qualified',
      });
    });
  });
});
