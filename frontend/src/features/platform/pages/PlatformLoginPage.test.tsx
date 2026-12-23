// Platform owner sign-in: the password can be shown and hidden, and the form still submits
// exactly what was typed. Test values only.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { PlatformAuthContext, type PlatformAuthValue } from '../platformAuthContext';
import { PlatformLoginPage } from './PlatformLoginPage';

const TEST_PASSWORD = 'test-only-Passw0rd!';

function renderPage(login: PlatformAuthValue['login'] = vi.fn(() => Promise.resolve())) {
  const value: PlatformAuthValue = {
    status: 'signedOut',
    admin: null,
    notice: null,
    login,
    logout: vi.fn(),
  };
  render(
    <MemoryRouter>
      <PlatformAuthContext.Provider value={value}>
        <PlatformLoginPage />
      </PlatformAuthContext.Provider>
    </MemoryRouter>,
  );
  return { login };
}

describe('platform owner sign-in: password visibility', () => {
  it('hides the password by default', () => {
    renderPage();
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    const toggle = screen.getByRole('button', { name: 'Show password' });
    expect(toggle).toBeVisible();
    expect(toggle.querySelector('svg')).not.toBeNull();
    expect(toggle).toHaveAttribute('type', 'button');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows the password on click and hides it again, keeping what was typed', async () => {
    const user = userEvent.setup();
    renderPage();
    const input = screen.getByLabelText('Password');
    await user.type(input, TEST_PASSWORD);

    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveValue(TEST_PASSWORD);
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveValue(TEST_PASSWORD);
    expect(input).toHaveAttribute('autocomplete', 'current-password');
  });

  it('toggling never submits the form; signing in sends exactly what was typed', async () => {
    const user = userEvent.setup();
    const { login } = renderPage();
    await user.type(screen.getByLabelText('Email'), 'owner@example.test');
    await user.type(screen.getByLabelText('Password'), TEST_PASSWORD);
    await user.type(screen.getByLabelText('Authenticator code'), '123456');

    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(login).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(login).toHaveBeenCalledExactlyOnceWith('owner@example.test', TEST_PASSWORD, '123456');
  });

  it('keeps the existing validation', async () => {
    const user = userEvent.setup();
    const { login } = renderPage();
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Enter your password')).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });
});
