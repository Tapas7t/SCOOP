import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui/Toast';
import { LiveUpdates } from './LiveUpdates';

type Handler = (payload: unknown) => void;
const handlers = new Map<string, Handler>();
const disconnect = vi.fn();

vi.mock('../../lib/realtime/socket', () => ({
  connectLive: () => ({
    on: (event: string, handler: Handler) => {
      handlers.set(event, handler);
    },
  }),
  disconnectLive: () => {
    disconnect();
  },
}));

function setup(role: 'admin' | 'agent') {
  handlers.clear();
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ToastProvider>
          <LiveUpdates role={role} />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const fire = (event: string, payload: unknown) => {
    act(() => {
      handlers.get(event)?.(payload);
    });
  };
  const keys = () => invalidate.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
  return { fire, keys, view };
}

describe('LiveUpdates', () => {
  it('toasts a lead given to the agent and refreshes their lists', () => {
    const { fire, keys } = setup('agent');
    fire('lead:assigned', { leadId: 'l1', name: 'Asha Rao' });
    expect(screen.getByRole('link', { name: 'New lead: Asha Rao' })).toHaveAttribute(
      'href',
      '/agent/leads/l1',
    );
    expect(keys()).toEqual(expect.arrayContaining(['["leads"]', '["lead","l1"]']));
  });

  it('updates the bell and toasts rule alerts, linking admins to the lead', () => {
    const { fire, keys } = setup('admin');
    fire('notification:new', {
      id: 'n1',
      type: 'lead_overdue',
      title: 'Overdue: Asha Rao',
      body: 'Not contacted within 4 working hours of assignment.',
      leadId: 'l1',
      importId: null,
      createdAt: '2026-12-17T10:00:00.000Z',
    });
    expect(keys()).toContain('["notifications"]');
    expect(screen.getByRole('link', { name: 'Overdue: Asha Rao' })).toHaveAttribute(
      'href',
      '/admin/leads/l1',
    );
  });

  it('refreshes quietly for other changes and lets a toast be closed', () => {
    const { fire, keys } = setup('agent');
    fire('lead:updated', { leadIds: ['l2'] });
    fire('import:progress', { importId: 'i1', status: 'processing', processed: 5, total: 10 });
    expect(keys()).toEqual(expect.arrayContaining(['["lead","l2"]', '["imports","i1"]']));
    expect(screen.queryByRole('link')).toBeNull();

    fire('followup:due', { followUpId: 'f1', leadId: 'l3', title: 'Follow up with Ravi' });
    const close = screen.getByRole('button', { name: 'Close' });
    act(() => {
      close.click();
    });
    expect(screen.queryByText('Follow up with Ravi')).toBeNull();
  });

  it('closes the connection when the layout goes away', () => {
    const { view } = setup('agent');
    view.unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});
