import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { refreshClient } from '../../../lib/api/refreshClient';
import { apiError, type FakeReply, fakeAdapter } from '../../../test/axiosMock';
import { authValue, renderWithAuth } from '../../../test/renderWithAuth';
import type { AuthContextValue } from '../authContext';
import { LoginPage } from './LoginPage';

function renderLogin(login: AuthContextValue['login']) {
  renderWithAuth(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup/waiting" element={<p>Waiting page</p>} />
      </Routes>
    </MemoryRouter>,
    authValue({ status: 'anonymous', user: null }, { login }),
  );
  return userEvent.setup();
}

async function fillAndSubmit(
  user: ReturnType<typeof userEvent.setup>,
  identifier: string,
  password: string,
) {
  if (identifier) await user.type(screen.getByLabelText('Email or phone number'), identifier);
  if (password) await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Log in' }));
}

describe('LoginPage', () => {
  it('validates the form before calling the API', async () => {
    const login = vi.fn<AuthContextValue['login']>();
    const user = renderLogin(login);

    await fillAndSubmit(user, '', '');
    expect(await screen.findByText('Enter your email or phone number')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Email or phone number'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Enter a valid email or phone number')).toBeInTheDocument();
    expect(screen.getByLabelText('Email or phone number')).toHaveAttribute('aria-invalid', 'true');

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
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Incorrect email, phone number or password.',
    );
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
    const login = vi.fn<AuthContextValue['login']>().mockRejectedValue(
      apiError(400, 'VALIDATION_ERROR', 'Invalid request', {
        identifier: ['Email is not allowed'],
      }),
    );
    const user = renderLogin(login);
    await fillAndSubmit(user, 'a@b.example', 'password');
    expect(await screen.findByText('Email is not allowed')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('logs in with a phone number as typed', async () => {
    const login = vi.fn<AuthContextValue['login']>().mockRejectedValue(new Error('stop'));
    const user = renderLogin(login);
    await fillAndSubmit(user, ' 98111 22233 ', 'scoop-dev-password');
    await waitFor(() => {
      expect(login).toHaveBeenCalledWith('98111 22233', 'scoop-dev-password');
    });
  });

  it('links to business signup, never to the platform login', () => {
    renderLogin(vi.fn<AuthContextValue['login']>());
    expect(screen.getByRole('link', { name: 'Create a business account' })).toHaveAttribute(
      'href',
      '/signup',
    );
    expect(document.querySelector('a[href^="/platform"]')).toBeNull();
  });

  it('sends a signed-up owner to the waiting screen while the business is pending', async () => {
    const login = vi
      .fn<AuthContextValue['login']>()
      .mockRejectedValue(apiError(403, 'TENANT_PENDING', 'Waiting for approval'));
    const user = renderLogin(login);
    await fillAndSubmit(user, 'owner@new-biz.example', 'owner-pass-1');
    expect(await screen.findByText('Waiting page')).toBeInTheDocument();
  });

  it('asks an owner to confirm their email first and offers a new link', async () => {
    const login = vi
      .fn<AuthContextValue['login']>()
      .mockRejectedValue(apiError(403, 'EMAIL_NOT_VERIFIED', 'Confirm your email first'));
    const user = renderLogin(login);
    await fillAndSubmit(user, 'owner@new-biz.example', 'owner-pass-1');
    expect(await screen.findByText(/Confirm your email first/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send me a new link' })).toBeInTheDocument();
  });

  it('explains a rejected business', async () => {
    const login = vi
      .fn<AuthContextValue['login']>()
      .mockRejectedValue(apiError(403, 'TENANT_REJECTED', 'Not approved'));
    const user = renderLogin(login);
    await fillAndSubmit(user, 'owner@new-biz.example', 'owner-pass-1');
    expect(await screen.findByRole('alert')).toHaveTextContent(/wasn't approved/);
  });
});

describe('LoginPage: a new verification link', () => {
  const originalAdapter = refreshClient.defaults.adapter;
  afterEach(() => {
    refreshClient.defaults.adapter = originalAdapter;
  });

  async function unverifiedLogin(...replies: (() => FakeReply | Promise<FakeReply>)[]) {
    const sent: unknown[] = [];
    refreshClient.defaults.adapter = fakeAdapter((config) => {
      sent.push({ url: config.url, body: JSON.parse(config.data as string) as unknown });
      const reply = replies.shift();
      if (!reply) throw new Error('unexpected extra request');
      return reply();
    });
    const user = renderLogin(
      vi
        .fn<AuthContextValue['login']>()
        .mockRejectedValue(apiError(403, 'EMAIL_NOT_VERIFIED', 'Confirm your email first')),
    );
    await fillAndSubmit(user, 'owner@new-biz.example', 'owner-pass-1');
    const button = await screen.findByRole('button', { name: 'Send me a new link' });
    return { user, sent, button };
  }
  const sentOk = () => ({
    status: 200,
    data: { success: true, data: { message: 'We have sent a new link.' } },
  });

  it('sends one request per click, to the address now in the field', async () => {
    let finish: (reply: FakeReply) => void = () => undefined;
    const { user, sent, button } = await unverifiedLogin(
      () => new Promise<FakeReply>((resolve) => (finish = resolve)),
    );
    expect(button).toBeEnabled();
    expect(sent).toEqual([]);
    const field = screen.getByLabelText('Email or phone number');
    await user.clear(field);
    await user.type(field, ' corrected@new-biz.example ');
    await user.dblClick(button);
    expect(await screen.findByRole('button', { name: 'Sending…' })).toBeDisabled();
    finish(sentOk());
    expect(await screen.findByText('We have sent a new link.')).toBeInTheDocument();
    expect(sent).toEqual([
      { url: '/auth/resend-verification', body: { email: 'corrected@new-biz.example' } },
    ]);
  });

  it("shows the server's reason, e.g. a business rejected before it was confirmed", async () => {
    await unverifiedLogin(sentOk);
    expect(screen.getByText('Confirm your email first')).toBeInTheDocument();
  });

  it('shows the hourly limit, allows another try, then clears the error', async () => {
    const { user, sent, button } = await unverifiedLogin(
      () => ({
        status: 429,
        data: { success: false, error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Slow down' } },
      }),
      sentOk,
    );
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Try again in an hour/);
    await user.click(screen.getByRole('button', { name: 'Send me a new link' }));
    expect(await screen.findByText('We have sent a new link.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(sent).toHaveLength(2);
  });
});
