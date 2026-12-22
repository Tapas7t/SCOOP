// Phone checks on the Edit member form. People and numbers are made up.
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PHONE_ERROR } from '../../lib/phone';
import { ok, renderPage } from '../../test/renderPage';
import { EditMemberDialog } from './EditMemberDialog';
import type { TeamMember } from './types';

function setup({ phone = null, country = 'IN' }: { phone?: string | null; country?: string } = {}) {
  const member: TeamMember = {
    id: 'm1',
    name: 'Rahul Agent',
    email: 'rahul@acme-realty.example',
    phone,
    role: 'agent',
    status: 'active',
    availability: 'available',
    leadCap: null,
    openLeads: 3,
    createdAt: '2026-12-01T00:00:00.000Z',
  };
  const onClose = vi.fn();
  const { calls, user } = renderPage({
    ui: <EditMemberDialog member={member} onClose={onClose} />,
    path: '/admin/team',
    url: '/admin/team',
    tenant: { country },
    handler: () => ok(member),
  });
  const field = screen.getByLabelText('Phone');
  const save = () => user.click(screen.getByRole('button', { name: 'Save changes' }));
  const sent = () => calls.filter((c) => c.method === 'PATCH').map((c) => c.body);
  return { user, field, save, sent, onClose };
}

describe('EditMemberDialog: phone', () => {
  it.each(['98765', '98765 43210 99999', 'not a number', '98765 43210 ext 5'])(
    'refuses "%s" on the field and sends nothing',
    async (typed) => {
      const { user, field, save, sent, onClose } = setup();
      await user.type(field, typed);
      await save();
      expect(await screen.findByText(PHONE_ERROR)).toBeInTheDocument();
      expect(field).toBeInvalid();
      expect(field).toHaveAccessibleDescription(PHONE_ERROR);
      expect(field).toHaveFocus();
      expect(sent()).toEqual([]);
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it('saves a valid number once a bad one is corrected', async () => {
    const { user, field, save, sent, onClose } = setup();
    await user.type(field, '98765');
    await save();
    expect(await screen.findByText(PHONE_ERROR)).toBeInTheDocument();
    await user.type(field, ' 43210');
    expect(screen.queryByText(PHONE_ERROR)).not.toBeInTheDocument();
    await save();
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(sent()).toMatchObject([{ phone: '98765 43210' }]);
  });

  it("reads a number without a country code in the business's country", async () => {
    const uae = setup({ country: 'AE' });
    // An Indian mobile is not a UAE number.
    await uae.user.type(uae.field, '98765 43210');
    await uae.save();
    expect(await screen.findByText(PHONE_ERROR)).toBeInTheDocument();
    expect(uae.sent()).toEqual([]);

    await uae.user.clear(uae.field);
    await uae.user.type(uae.field, '050 123 4567');
    await uae.save();
    await waitFor(() => {
      expect(uae.sent()).toMatchObject([{ phone: '050 123 4567' }]);
    });
  });

  it('leaves an unchanged saved number alone, and checks it once edited', async () => {
    // Stored under older number data: no longer valid, but not this edit's problem.
    const { user, field, save, sent, onClose } = setup({ phone: '+911234567' });
    expect(field).toHaveValue('+911234567');
    await user.type(field, '8');
    await save();
    expect(await screen.findByText(PHONE_ERROR)).toBeInTheDocument();
    expect(sent()).toEqual([]);

    await user.type(field, '{Backspace}');
    await save();
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(sent()).toMatchObject([{ phone: '+911234567' }]);
  });

  it('an emptied field removes the number', async () => {
    const { user, field, save, sent } = setup({ phone: '+919876543210' });
    await user.clear(field);
    await save();
    await waitFor(() => {
      expect(sent()).toMatchObject([{ phone: null }]);
    });
  });
});
