import { screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../../../test/renderPage';
import { makeUser } from '../../../test/renderWithAuth';
import { AuthContext } from '../authContext';
import { ChangePasswordPage } from './ChangePasswordPage';

describe('ChangePasswordPage (TEAM-6)', () => {
  it('sends someone without a temporary password straight home', async () => {
    renderPage({
      ui: <ChangePasswordPage />,
      path: '/change-password',
      url: '/change-password',
      role: 'agent',
      handler: () => ok({}),
    });
    expect(await screen.findByText('Elsewhere')).toBeInTheDocument();
  });

  it('asks for the temporary password and a new one, then saves', async () => {
    const agent = { ...makeUser('agent'), mustChangePassword: true };
    const { calls, user, auth } = renderPage({
      ui: (
        <AuthContextOverride user={agent}>
          <ChangePasswordPage />
        </AuthContextOverride>
      ),
      path: '/change-password',
      url: '/change-password',
      role: 'agent',
      handler: () => ok({ message: 'Password changed' }),
    });
    expect(
      await screen.findByRole('heading', { name: 'Set your own password' }),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('Temporary password'), 'Temp-pass-123');
    await user.type(screen.getByLabelText('New password'), 'Temp-pass-123');
    await user.type(screen.getByLabelText('Confirm new password'), 'Temp-pass-123');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(
      await screen.findByText('Choose a password different from the current one'),
    ).toBeInTheDocument();

    await user.clear(screen.getByLabelText('New password'));
    await user.clear(screen.getByLabelText('Confirm new password'));
    await user.type(screen.getByLabelText('New password'), 'My-own-pass-1');
    await user.type(screen.getByLabelText('Confirm new password'), 'My-own-pass-1');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => {
      expect(calls.find((c) => c.url === '/auth/change-password')?.body).toEqual({
        currentPassword: 'Temp-pass-123',
        newPassword: 'My-own-pass-1',
      });
    });
    await waitFor(() => {
      expect(auth.reloadUser).toHaveBeenCalled();
    });
  });
});

/** Swaps in a user on a temporary password, keeping renderPage's mocks. */
function AuthContextOverride({
  user,
  children,
}: {
  user: ReturnType<typeof makeUser> & { mustChangePassword: boolean };
  children: ReactNode;
}) {
  return (
    <AuthContext.Consumer>
      {(value) =>
        value && (
          <AuthContext.Provider value={{ ...value, state: { status: 'authenticated', user } }}>
            {children}
          </AuthContext.Provider>
        )
      }
    </AuthContext.Consumer>
  );
}
