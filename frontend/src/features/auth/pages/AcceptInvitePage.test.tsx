import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authValue, makeUser } from '../../../test/renderWithAuth';
import * as authApi from '../api';
import { AuthContext, type AuthState } from '../authContext';
import { AcceptInvitePage } from './AcceptInvitePage';

const TOKEN = 'abcDEF123_-abcDEF123_-abcDEF123_-abcDEF123_';
const INVITE = {
  name: 'Esha Patel',
  email: 'esha@acme-realty.example',
  role: 'agent' as const,
  businessName: 'Acme Realty',
};

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

/** Renders the page with a real auth state that logout() moves to anonymous. */
function setup(initial: AuthState) {
  window.history.pushState(null, '', `/accept-invite#token=${TOKEN}`);
  const logout = vi.fn();
  function Harness() {
    const [state, setState] = useState<AuthState>(initial);
    const value = authValue(state, {
      logout: async () => {
        logout();
        await Promise.resolve();
        setState({ status: 'anonymous', user: null });
      },
    });
    return (
      <AuthContext.Provider value={value}>
        <MemoryRouter initialEntries={['/accept-invite']}>
          <Routes>
            <Route path="/accept-invite" element={<AcceptInvitePage />} />
            <Route path="/login" element={<p>login page</p>} />
            <Route path="/" element={<p>home page</p>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    );
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>,
  );
  return { logout, user: userEvent.setup() };
}

describe('AcceptInvitePage', () => {
  it('pre-fills the name the admin entered and finishes on the login page', async () => {
    const preview = vi.spyOn(authApi, 'previewInvite').mockResolvedValue(INVITE);
    const accept = vi.spyOn(authApi, 'acceptInvite').mockResolvedValue();
    const { user, logout } = setup({ status: 'anonymous', user: null });

    expect(
      await screen.findByRole('heading', { name: 'Join Acme Realty on Scoop' }),
    ).toBeInTheDocument();
    expect(preview).toHaveBeenCalledWith(TOKEN);
    expect(window.location.hash).toBe('');
    expect(screen.getByText(INVITE.email)).toBeInTheDocument();
    expect(screen.getByLabelText('Your name')).toHaveValue('Esha Patel');

    await user.type(screen.getByLabelText('Password'), 'Long-enough-1');
    await user.type(screen.getByLabelText('Confirm password'), 'Long-enough-1');
    await user.click(screen.getByRole('button', { name: 'Set password' }));

    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(accept).toHaveBeenCalledWith({
      token: TOKEN,
      name: 'Esha Patel',
      password: 'Long-enough-1',
    });
    expect(logout).not.toHaveBeenCalled();
  });

  it('asks before signing out someone else who is signed in', async () => {
    vi.spyOn(authApi, 'previewInvite').mockResolvedValue(INVITE);
    const { user, logout } = setup({ status: 'authenticated', user: makeUser('admin') });

    expect(
      await screen.findByText("You're signed in as Asha Admin. Sign out and continue?"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(logout).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Sign out and continue' }));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(await screen.findByLabelText('Your name')).toHaveValue('Esha Patel');
  });

  it('lets them stay signed in', async () => {
    vi.spyOn(authApi, 'previewInvite').mockResolvedValue(INVITE);
    const { user, logout } = setup({ status: 'authenticated', user: makeUser('admin') });
    await user.click(await screen.findByRole('link', { name: 'Stay signed in' }));
    expect(await screen.findByText('home page')).toBeInTheDocument();
    expect(logout).not.toHaveBeenCalled();
  });

  it('explains an expired link', async () => {
    vi.spyOn(authApi, 'previewInvite').mockRejectedValue(new Error('400'));
    setup({ status: 'anonymous', user: null });
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid or has expired/i);
  });
});
