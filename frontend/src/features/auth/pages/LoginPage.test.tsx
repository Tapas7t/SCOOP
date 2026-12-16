import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { apiError } from '../../../test/axiosMock';
import { authValue, renderWithAuth } from '../../../test/renderWithAuth';
import type { AuthContextValue } from '../authContext';
import { LoginPage } from './LoginPage';

function renderLogin(login: AuthContextValue['login']) {
  renderWithAuth(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
      </Routes>
    </MemoryRouter>,
    authValue({ status: 'anonymous', user: null }, { login }),
  );
  return userEvent.setup();
}

async function fillAndSubmit(
  user: ReturnType<typeof userEvent.setup>,
  email: string,
  password: string,
) {
  if (email) await user.type(screen.getByLabelText('Email'), email);
  if (password) await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Log in' }));
}

describe('LoginPage', () => {
  it('validates the form before calling the API', async () => {
    const login = vi.fn<AuthContextValue['login']>();
    const user = renderLogin(login);

    await fillAndSubmit(user, '', '');
    expect(await screen.findByText('Enter your email')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Email'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');

    expect(login).not.toHaveBeenCalled();
  });

  it('submits trimmed credentials', async () => {
    const login = vi.fn<AuthContextValue['login']>().mockRejectedValue(new Error('stop'));
    const user = renderLogin(login);
    await fillAndSubmit(user, '  rahul@acme-realty.example ', 'scoop-dev-password');
    await waitFor(() => {
      expect(login).toHaveBeenCalledWith('rahul@acme-realty.example', 'scoop-dev-password');
    });
  });

  it('shows a clear message for INVALID_CREDENTIALS', async () => {
    const login = vi
      .fn<AuthContextValue['login']>()
      .mockRejectedValue(apiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password'));
    const user = renderLogin(login);
    await fillAndSubmit(user, 'a@b.example', 'wrong-password');
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.');
  });

  it('shows a clear message for ACCOUNT_LOCKED', async () => {
    const login = vi
      .fn<AuthContextValue['login']>()
      .mockRejectedValue(apiError(423, 'ACCOUNT_LOCKED', 'Too many failed login attempts.'));
    const user = renderLogin(login);
    await fillAndSubmit(user, 'a@b.example', 'wrong-password');
    expect(await screen.findByRole('alert')).toHaveTextContent(/locked for 15 minutes/i);
  });

  it('puts VALIDATION_ERROR field messages from the API under the fields', async () => {
    const login = vi
      .fn<AuthContextValue['login']>()
      .mockRejectedValue(
        apiError(400, 'VALIDATION_ERROR', 'Invalid request', { email: ['Email is not allowed'] }),
      );
    const user = renderLogin(login);
    await fillAndSubmit(user, 'a@b.example', 'password');
    expect(await screen.findByText('Email is not allowed')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
