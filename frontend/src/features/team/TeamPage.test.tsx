import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../test/renderPage';
import { TeamPage } from './TeamPage';
import type { TeamMember } from './types';

function member(overrides: Partial<TeamMember>): TeamMember {
  return {
    id: 'm1',
    name: 'Rahul Agent',
    email: 'rahul@acme-realty.example',
    phone: null,
    role: 'agent',
    status: 'active',
    availability: 'available',
    leadCap: null,
    openLeads: 3,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const team = [
  member({ id: 'u1', name: 'Asha Admin', role: 'admin', openLeads: 0 }),
  member({}),
  member({ id: 'm2', name: 'Priya Agent', email: 'priya@acme-realty.example', openLeads: 1 }),
];

function list(data: TeamMember[]) {
  return {
    status: 200,
    data: {
      success: true,
      data,
      pagination: { total: data.length, page: 1, limit: 20, totalPages: 1 },
    },
  };
}

describe('TeamPage', () => {
  it('deactivates a member and hands their leads to another agent', async () => {
    const { calls, user } = renderPage({
      ui: <TeamPage />,
      path: '/admin/team',
      url: '/admin/team',
      handler: (call) => {
        if (call.method === 'POST')
          return ok({ member: member({ status: 'deactivated' }), leadsMoved: 3 });
        return list(call.params.status === 'active' ? team.slice(1) : team);
      },
    });

    expect(await screen.findByText('(you)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Deactivate Rahul Agent' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate Rahul Agent?' });
    expect(within(dialog).getByText(/has 3 open leads/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('radio', { name: /Give them to one agent/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    expect(
      await within(dialog).findByText('Choose the agent who takes over the leads.'),
    ).toBeInTheDocument();

    const agentSelect = within(dialog).getByLabelText('Agent');
    expect(within(agentSelect).queryByText(/Rahul Agent/)).not.toBeInTheDocument();
    await user.selectOptions(agentSelect, 'm2');
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')).toMatchObject({
        url: '/team/m1/deactivate',
        body: { handover: 'm2' },
      });
    });
  });

  it('shows the last-admin error on a demotion', async () => {
    const { user } = renderPage({
      ui: <TeamPage />,
      path: '/admin/team',
      url: '/admin/team',
      handler: (call) =>
        call.method === 'PATCH'
          ? {
              status: 403,
              data: {
                success: false,
                error: {
                  code: 'CANNOT_SELF_DEMOTE',
                  message: 'A business needs at least one active admin',
                },
              },
            }
          : list(team),
    });
    await user.click(await screen.findByRole('button', { name: 'Edit Asha Admin' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Asha Admin' });
    await user.selectOptions(within(dialog).getByLabelText('Role'), 'agent');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(
      await within(dialog).findByText('A business needs at least one active admin'),
    ).toBeInTheDocument();
  });

  it('adds a member with a temporary password and shows what to hand over', async () => {
    const { calls, user } = renderPage({
      ui: <TeamPage />,
      path: '/admin/team',
      url: '/admin/team',
      handler: (call) => {
        if (call.method === 'POST' && call.url === '/team/members') {
          return {
            status: 201,
            data: {
              success: true,
              data: member({
                id: 'm9',
                name: 'Sunil Kumar',
                email: null,
                phone: '+919730012345',
                mustChangePassword: true,
              }),
            },
          };
        }
        return list(team);
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Add member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a team member' });
    await user.click(within(dialog).getByRole('button', { name: 'Temporary password' }));
    await user.type(within(dialog).getByLabelText('Name'), 'Sunil Kumar');
    await user.type(within(dialog).getByLabelText('Mobile number'), '97300 12345');
    await user.click(within(dialog).getByRole('button', { name: 'Add member' }));
    expect(await within(dialog).findByText('Use at least 8 characters')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Generate' }));
    const password = within(dialog).getByLabelText<HTMLInputElement>('Temporary password').value;
    expect(password).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    await user.click(within(dialog).getByRole('button', { name: 'Add member' }));

    await waitFor(() => {
      expect(calls.find((c) => c.url === '/team/members')?.body).toEqual({
        name: 'Sunil Kumar',
        phone: '97300 12345',
        role: 'agent',
        temporaryPassword: password,
      });
    });
    expect(await within(dialog).findByText(password)).toBeInTheDocument();
    expect(within(dialog).getByText(/Sunil Kumar is added/)).toBeInTheDocument();
  });

  it('marks members who still have a temporary password and copes with no email', async () => {
    renderPage({
      ui: <TeamPage />,
      path: '/admin/team',
      url: '/admin/team',
      handler: () =>
        list([
          ...team,
          member({ id: 'm9', name: 'Sunil Kumar', email: null, mustChangePassword: true }),
        ]),
    });
    expect(await screen.findByText('Temporary password')).toBeInTheDocument();
  });
});
