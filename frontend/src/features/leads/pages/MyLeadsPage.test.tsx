import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderPage } from '../../../test/renderPage';
import { makeLead, paginated } from '../testData';
import { MyLeadsPage } from './MyLeadsPage';

describe('MyLeadsPage', () => {
  it('lists the agent leads per tab', async () => {
    const { calls, user } = renderPage({
      ui: <MyLeadsPage />,
      path: '/agent',
      url: '/agent',
      role: 'agent',
      handler: (call) =>
        paginated(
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
    expect(calls[0]?.params).toMatchObject({ status: 'new', page: 1 });

    await user.click(screen.getByRole('tab', { name: 'Closed' }));
    expect(await screen.findByText('Diya Patel')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Follow-ups due' }));
    await waitFor(() => {
      expect(calls.at(-1)?.params).toHaveProperty('followUpDueBefore');
    });
  });

  it('searches', async () => {
    const { calls, user } = renderPage({
      ui: <MyLeadsPage />,
      path: '/agent',
      url: '/agent?tab=open',
      role: 'agent',
      handler: () => paginated([]),
    });
    expect(await screen.findByText('Nothing here yet.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Search my leads'), '98765');
    await waitFor(() => {
      expect(calls.at(-1)?.params).toMatchObject({
        search: '98765',
        status: 'new,contacted,qualified',
      });
    });
  });
});
