import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authValue, renderWithAuth } from '../../test/renderWithAuth';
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
});
