import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../test/renderPage';
import type { BusinessSettings } from './api';
import { SettingsPage } from './SettingsPage';

const settings: BusinessSettings = {
  name: 'Acme Realty',
  timezone: 'Asia/Kolkata',
  country: 'IN',
  currency: 'INR',
  leadSources: [],
  lostReasons: [],
  openLeadCap: null,
  rules: {
    firstContactHours: 4,
    staleDays: 7,
    autoReassign: { enabled: false, afterHours: 4 },
    workingHours: { days: [1, 2, 3, 4, 5, 6], start: '09:30', end: '18:30' },
  },
};

function setup(url = '/admin/settings?tab=rules') {
  return renderPage({
    ui: <SettingsPage />,
    path: '/admin/settings',
    url,
    handler: (call) => {
      if (call.url === '/settings/delete-business') {
        const { confirmName } = call.body as { confirmName: string };
        return confirmName.trim().toLowerCase() === 'acme realty'
          ? ok({ deletedAt: '2026-12-18T10:00:00.000Z', purgeAfterDays: 30 })
          : {
              status: 400,
              data: {
                success: false,
                error: { code: 'CONFIRM_TEXT_MISMATCH', message: 'Type the business name exactly' },
              },
            };
      }
      if (call.method === 'PATCH') {
        const body = call.body as Partial<BusinessSettings>;
        return ok({ ...settings, ...body, rules: { ...settings.rules, ...body.rules } });
      }
      return ok(settings);
    },
  });
}

describe('SettingsPage rules', () => {
  it('shows the current rules and saves changes', async () => {
    const { calls, user } = setup();
    const hours = await screen.findByLabelText('First contact within (working hours)');
    expect(hours).toHaveValue('4');
    expect(screen.getByRole('button', { name: 'Saturday' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Sunday' })).toHaveAttribute('aria-pressed', 'false');

    await user.clear(hours);
    await user.type(hours, '2');
    await user.click(screen.getByRole('button', { name: 'Saturday' }));
    await user.click(screen.getByRole('switch', { name: 'Reassign untouched leads' }));
    const after = screen.getByLabelText('After a further (working hours)');
    await user.clear(after);
    await user.type(after, '3');
    await user.click(screen.getByRole('button', { name: 'Save rules' }));

    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        rules: {
          firstContactHours: 2,
          staleDays: 7,
          autoReassign: { enabled: true, afterHours: 3 },
          workingHours: { days: [1, 2, 3, 4, 5], start: '09:30', end: '18:30' },
        },
      });
    });
    expect(await screen.findByText('Rules saved.')).toBeInTheDocument();
  });

  it('checks the values before saving', async () => {
    const { calls, user } = setup();
    const hours = await screen.findByLabelText('First contact within (working hours)');
    await user.clear(hours);
    await user.type(hours, '0');
    const closes = screen.getByLabelText('Closes');
    await user.clear(closes);
    await user.type(closes, '08:00');
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']) {
      await user.click(screen.getByRole('button', { name: day }));
    }
    await user.click(screen.getByRole('button', { name: 'Save rules' }));

    expect(await screen.findByText('Between 1 and 72')).toBeInTheDocument();
    expect(screen.getByText('Must be after the start time')).toBeInTheDocument();
    expect(screen.getByText('Pick at least one working day')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });
});

describe('SettingsPage tabs', () => {
  it('opens on General and saves only the changed business details', async () => {
    const { calls, user } = setup('/admin/settings');
    expect(screen.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true');
    const name = await screen.findByLabelText('Business name');
    expect(name).toHaveValue('Acme Realty');
    expect(screen.getByLabelText('Time zone')).toHaveValue('Asia/Kolkata');
    expect(screen.getByLabelText('Default phone country')).toHaveValue('IN');
    expect(screen.getByRole('button', { name: 'Save details' })).toBeDisabled();

    await user.clear(name);
    await user.type(name, 'Acme Homes');
    await user.selectOptions(screen.getByLabelText('Currency'), 'AED');
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        name: 'Acme Homes',
        currency: 'AED',
      });
    });
    expect(await screen.findByText('Business details saved.')).toBeInTheDocument();
  }, 15_000);

  it('edits the lists: add, refuse duplicates, remove, save', async () => {
    const { calls, user } = setup('/admin/settings?tab=lists');
    const add = await screen.findByLabelText('Add a source');
    await user.type(add, 'Walk-in{Enter}');
    await user.type(add, 'walk-in{Enter}');
    expect(screen.getByText('“walk-in” is already in the list.')).toBeInTheDocument();
    await user.clear(add);
    await user.type(add, 'Website{Enter}');
    await user.click(screen.getByRole('button', { name: 'Remove Walk-in' }));
    await user.click(screen.getByRole('button', { name: 'Save lead sources' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ leadSources: ['Website'] });
    });
  });

  it('deletes the business only after the name is typed', async () => {
    const { calls, user } = setup('/admin/settings?tab=danger');
    await user.click(await screen.findByRole('button', { name: 'Delete business' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete Acme Realty?' });
    const confirm = within(dialog).getByRole('button', { name: 'Delete business' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Type Acme Realty to confirm'), 'acme realty');
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    await waitFor(() => {
      expect(calls.find((c) => c.url === '/settings/delete-business')?.body).toEqual({
        confirmName: 'acme realty',
      });
    });
  });

  it('renames the deal value and turns it off (SET-6)', async () => {
    const { calls, user, auth } = setup('/admin/settings');
    const name = await screen.findByLabelText('Name for the amount');
    expect(name).toHaveValue('Deal value');
    await user.click(screen.getByRole('button', { name: 'Course fee' }));
    expect(name).toHaveValue('Course fee');
    const panel = name.closest('section') ?? document.body;
    await user.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        dealValue: { enabled: true, label: 'Course fee' },
      });
    });
    expect(auth.reloadUser).toHaveBeenCalled();

    await user.click(screen.getByRole('switch', { name: /Ask for an amount/ }));
    expect(screen.queryByLabelText('Name for the amount')).not.toBeInTheDocument();
  });
});
