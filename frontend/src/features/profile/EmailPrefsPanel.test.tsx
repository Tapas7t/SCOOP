import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../test/renderPage';
import { EmailPrefsPanel } from './EmailPrefsPanel';

describe('EmailPrefsPanel', () => {
  it('turns follow-up reminder emails off', async () => {
    const { calls, user, auth } = renderPage({
      ui: <EmailPrefsPanel />,
      path: '/agent/profile',
      url: '/agent/profile',
      role: 'agent',
      handler: () => ok({ emailPrefs: { followUpReminders: false, dailyDigest: true } }),
    });
    const reminders = screen.getByRole('switch', { name: 'Follow-up reminders' });
    expect(reminders).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Morning summary' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    await user.click(reminders);
    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: 'PATCH',
          url: '/users/me/email-prefs',
          body: { followUpReminders: false },
        }),
      );
    });
    expect(auth.reloadUser).toHaveBeenCalled();
  });
});
