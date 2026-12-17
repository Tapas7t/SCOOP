import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../../test/renderPage';
import { makeLead, paginated } from '../testData';
import { AdminLeadsPage } from './AdminLeadsPage';

const agent = {
  id: 'a1',
  name: 'Priya Agent',
  email: 'priya@acme-realty.example',
  phone: null,
  role: 'agent',
  status: 'active',
  availability: 'available',
  leadCap: null,
  openLeads: 4,
  createdAt: '2026-12-01T00:00:00.000Z',
};

describe('AdminLeadsPage', () => {
  it('filters and bulk-assigns selected leads', async () => {
    const { calls, user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads',
      handler: (call) => {
        if (call.url === '/team') return paginated([agent]);
        if (call.url === '/leads/assign')
          return ok({ assigned: 2, unchanged: 0, notFound: 0, leftover: 0, perAgent: [] });
        return paginated([
          makeLead({
            assignedTo: null,
            assignee: null,
            flags: { overdue: false, stale: false, needsAssignment: true },
          }),
          makeLead({ id: 'lead2', name: 'Kabir Reddy' }),
        ]);
      },
    });

    expect(await screen.findByText('Kabir Reddy')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: /Needs assignment/ })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Assigned to'), 'unassigned');
    await waitFor(() => {
      expect(calls.filter((c) => c.url === '/leads').at(-1)?.params).toMatchObject({
        assignedTo: 'unassigned',
        page: 1,
      });
    });

    await user.click(screen.getByLabelText('Select all on this page'));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Assign selected to'), 'a1');
    await user.click(screen.getByRole('button', { name: 'Assign' }));

    await waitFor(() => {
      expect(calls.find((c) => c.url === '/leads/assign')?.body).toEqual({
        leadIds: ['lead1', 'lead2'],
        agentId: 'a1',
      });
    });
    expect(await screen.findByText('2 leads assigned to Priya Agent.')).toBeInTheDocument();
  });

  it('auto-assigns round-robin and reports NO_ELIGIBLE_AGENT', async () => {
    let attempt = 0;
    const { calls, user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads',
      handler: (call) => {
        if (call.url === '/team') return paginated([agent]);
        if (call.url === '/leads/assign') {
          attempt += 1;
          if (attempt === 2) {
            return {
              status: 409,
              data: {
                success: false,
                error: {
                  code: 'NO_ELIGIBLE_AGENT',
                  message:
                    'No agent can take leads right now: everyone is away or at their lead cap.',
                },
              },
            };
          }
          return ok({
            assigned: 2,
            unchanged: 0,
            notFound: 0,
            leftover: 1,
            perAgent: [
              { agentId: 'a1', name: 'Priya Agent', count: 1 },
              { agentId: 'a2', name: 'Rahul Agent', count: 1 },
            ],
          });
        }
        return paginated([
          makeLead(),
          makeLead({ id: 'lead2', name: 'Kabir Reddy' }),
          makeLead({ id: 'lead3', name: 'Meera Iyer' }),
        ]);
      },
    });

    await screen.findByText('Kabir Reddy');
    await user.click(screen.getByLabelText('Select all on this page'));
    await user.selectOptions(screen.getByLabelText('Assign selected to'), 'auto');
    await user.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => {
      expect(calls.find((c) => c.url === '/leads/assign')?.body).toMatchObject({ agentId: 'auto' });
    });
    expect(
      await screen.findByText(
        '2 leads shared round-robin (Priya Agent 1, Rahul Agent 1). 1 lead left as they were: every agent is away or at their cap.',
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByLabelText('Select all on this page'));
    await user.selectOptions(screen.getByLabelText('Assign selected to'), 'auto');
    await user.click(screen.getByRole('button', { name: 'Assign' }));
    expect(await screen.findByText(/No agent can take leads right now/)).toBeInTheDocument();
  });

  it('shows a link to the existing lead on DUPLICATE_LEAD', async () => {
    const { user } = renderPage({
      ui: <AdminLeadsPage />,
      path: '/admin/leads',
      url: '/admin/leads',
      handler: (call) => {
        if (call.method === 'POST') {
          return {
            status: 409,
            data: {
              success: false,
              error: {
                code: 'DUPLICATE_LEAD',
                message: 'dup',
                details: { existingLeadId: 'lead1' },
              },
            },
          };
        }
        return paginated([]);
      },
    });
    await user.click(await screen.findByRole('button', { name: 'New lead' }));
    const dialog = await screen.findByRole('dialog', { name: 'New lead' });
    await user.type(screen.getByLabelText('Name'), 'Aarav Sharma');
    await user.type(screen.getByLabelText('Phone'), '98765 43210');
    await user.click(screen.getByRole('button', { name: 'Create lead' }));
    expect(
      await screen.findByText('A lead with this phone number or email already exists.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open it' }));
    expect(dialog).not.toBeInTheDocument();
    expect(await screen.findByText('Elsewhere')).toBeInTheDocument();
  });
});
