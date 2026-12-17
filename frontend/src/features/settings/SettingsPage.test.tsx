import { screen, waitFor } from '@testing-library/react';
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

function setup() {
  return renderPage({
    ui: <SettingsPage />,
    path: '/admin/settings',
    url: '/admin/settings',
    handler: (call) => {
      if (call.method === 'PATCH') {
        const body = call.body as { rules: Partial<BusinessSettings['rules']> };
        return ok({ ...settings, rules: { ...settings.rules, ...body.rules } });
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
