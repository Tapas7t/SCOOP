import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authValue, makeUser, renderWithAuth } from '../../test/renderWithAuth';
import * as authApi from './api';
import { AcceptInvitePage } from './pages/AcceptInvitePage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { readHashToken, useHashToken } from './useHashToken';

const TOKEN = 'abcDEF123_-abcDEF123_-abcDEF123_-abcDEF123_';

function ShowToken() {
  const token = useHashToken();
  return <p data-testid="token">{token ?? 'none'}</p>;
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

const anonymous = authValue({ status: 'anonymous', user: null });

describe('readHashToken', () => {
  it('reads #token=...', () => {
    expect(readHashToken(`#token=${TOKEN}`)).toBe(TOKEN);
  });

  it('rejects a missing or malformed token', () => {
    expect(readHashToken('')).toBeNull();
    expect(readHashToken('#other=1')).toBeNull();
    expect(readHashToken('#token=short')).toBeNull();
    expect(readHashToken('#token=<script>alert(1)</script>aaaaaaaaaaaa')).toBeNull();
  });
});

describe('useHashToken', () => {
  it('reads the token, then removes it from the URL with history.replaceState', () => {
    window.history.pushState(null, '', `/accept-invite?x=1#token=${TOKEN}`);
    const lengthBefore = window.history.length;

    render(<ShowToken />);

    expect(screen.getByTestId('token')).toHaveTextContent(TOKEN);
    expect(window.location.hash).toBe('');
    expect(window.location.pathname + window.location.search).toBe('/accept-invite?x=1');
    expect(window.location.href).not.toContain(TOKEN);
    expect(window.history.length).toBe(lengthBefore); // replaced, not pushed
  });

  it('accept-invite page shows the form when the link has a token', () => {
    window.history.pushState(null, '', `/accept-invite#token=${TOKEN}`);
    renderWithAuth(
      <MemoryRouter>
        <AcceptInvitePage />
      </MemoryRouter>,
      anonymous,
    );
    expect(screen.getByRole('heading', { name: /join your team/i })).toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });

  it('reset page explains an invalid link when there is no token', () => {
    window.history.pushState(null, '', '/reset-password');
    renderWithAuth(
      <MemoryRouter>
        <ResetPasswordPage />
      </MemoryRouter>,
      anonymous,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/invalid or has expired/i);
  });

  it('after accepting, signs out whoever was signed in on this browser', async () => {
    window.history.pushState(null, '', `/accept-invite#token=${TOKEN}`);
    const accept = vi.spyOn(authApi, 'acceptInvite').mockResolvedValue();
    const value = authValue({ status: 'authenticated', user: makeUser('admin') });
    renderWithAuth(
      <MemoryRouter initialEntries={['/accept-invite']}>
        <Routes>
          <Route path="/accept-invite" element={<AcceptInvitePage />} />
          <Route path="/login" element={<p>login page</p>} />
        </Routes>
      </MemoryRouter>,
      value,
    );
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Your name'), 'Esha Tester');
    await user.type(screen.getByLabelText('Password'), 'long-enough-1');
    await user.type(screen.getByLabelText('Confirm password'), 'long-enough-1');
    await user.click(screen.getByRole('button', { name: 'Set password' }));

    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(accept).toHaveBeenCalledWith({
      token: TOKEN,
      name: 'Esha Tester',
      password: 'long-enough-1',
    });
    expect(value.logout).toHaveBeenCalledTimes(1);
  });
});
