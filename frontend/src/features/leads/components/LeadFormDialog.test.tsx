// Phone checks on the lead form, new and existing. People and numbers are made up.
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PHONE_ERROR } from '../../../lib/phone';
import { ok, renderPage } from '../../../test/renderPage';
import { makeLead } from '../testData';
import { LeadFormDialog } from './LeadFormDialog';

function setup({ savedPhone, country = 'IN' }: { savedPhone?: string; country?: string } = {}) {
  const lead = savedPhone === undefined ? undefined : makeLead({ phoneE164: savedPhone });
  const onClose = vi.fn();
  const { calls, user } = renderPage({
    ui: (
      <LeadFormDialog
        {...(lead ? { lead } : {})}
        open
        onClose={onClose}
        leadHref={(id) => `/admin/leads/${id}`}
      />
    ),
    path: '/admin/leads',
    url: '/admin/leads',
    tenant: { country },
    handler: (call) => ok(call.method === 'GET' ? [] : (lead ?? makeLead())),
  });
  const field = screen.getByLabelText('Phone');
  const save = () =>
    user.click(screen.getByRole('button', { name: lead ? 'Save' : 'Create lead' }));
  const sent = () => calls.filter((c) => c.method !== 'GET').map((c) => c.body);
  return { user, field, save, sent, onClose };
}

describe('LeadFormDialog: phone', () => {
  it.each(['98765', '98765 43210 99999', 'not a number', '98765 43210 ext 5'])(
    'refuses "%s" on the field and sends nothing',
    async (typed) => {
      const { user, field, save, sent, onClose } = setup();
      await user.type(screen.getByLabelText('Name'), 'Meera Iyer');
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

  it('creates the lead once a bad number is corrected', async () => {
    const { user, field, save, sent, onClose } = setup();
    await user.type(screen.getByLabelText('Name'), 'Meera Iyer');
    await user.type(field, '98765');
    await save();
    expect(await screen.findByText(PHONE_ERROR)).toBeInTheDocument();
    await user.type(field, ' 43210');
    await save();
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(sent()).toMatchObject([{ name: 'Meera Iyer', phone: '98765 43210' }]);
  });

  it("reads a number without a country code in the business's country", async () => {
    const { user, field, save, sent } = setup({ country: 'AE' });
    await user.type(screen.getByLabelText('Name'), 'Meera Iyer');
    // An Indian mobile is not a UAE number.
    await user.type(field, '98765 43210');
    await save();
    expect(await screen.findByText(PHONE_ERROR)).toBeInTheDocument();
    expect(sent()).toEqual([]);

    await user.clear(field);
    await user.type(field, '050 123 4567');
    await save();
    await waitFor(() => {
      expect(sent()).toMatchObject([{ phone: '050 123 4567' }]);
    });
  });

  it('leaves an unchanged saved number alone, and checks it once edited', async () => {
    // Stored under older number data: no longer valid, but not this edit's problem.
    const { user, field, save, sent, onClose } = setup({ savedPhone: '+911234567' });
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
});
