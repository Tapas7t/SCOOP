import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InternalAxiosRequestConfig } from 'axios';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { refreshClient } from '../../../lib/api/refreshClient';
import { type FakeReply, fakeAdapter } from '../../../test/axiosMock';
import { authValue, renderWithAuth } from '../../../test/renderWithAuth';
import { SignupPage } from './SignupPage';
import { VerifyEmailPage } from './VerifyEmailPage';

interface Call {
  method: string;
  url: string;
  body: unknown;
}

const OPTIONS = {
  open: true,
  needsApproval: true,
  industries: [
    { value: 'real_estate', label: 'Real estate', dealValueLabel: 'Deal value' },
    { value: 'education', label: 'Education', dealValueLabel: 'Course fee' },
    { value: 'insurance', label: 'Insurance', dealValueLabel: 'Premium' },
    { value: 'finance', label: 'Finance', dealValueLabel: 'Loan amount' },
    { value: 'other', label: 'Other', dealValueLabel: 'Deal value' },
  ],
};

const originalAdapter = refreshClient.defaults.adapter;
afterEach(() => {
  refreshClient.defaults.adapter = originalAdapter;
  window.location.hash = '';
});

function mockPublicApi(handler: (call: Call) => FakeReply | Promise<FakeReply>) {
  const calls: Call[] = [];
  refreshClient.defaults.adapter = fakeAdapter((config: InternalAxiosRequestConfig) => {
    const call = {
      method: (config.method ?? 'get').toUpperCase(),
      url: config.url ?? '',
      body: typeof config.data === 'string' ? (JSON.parse(config.data) as unknown) : undefined,
    };
    calls.push(call);
    return handler(call);
  });
  return calls;
}

function renderAt(url: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  renderWithAuth(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
    authValue({ status: 'anonymous', user: null }),
  );
  return userEvent.setup();
}

const fail = (
  status: number,
  code: string,
  message: string,
  fields?: Record<string, string[]>,
): FakeReply => ({
  status,
  data: { success: false, error: { code, message, ...(fields ? { fields } : {}) } },
});

const ok = (data: unknown, status = 200): FakeReply => ({
  status,
  data: { success: true, data },
});

describe('SignupPage', () => {
  it('signs a business up and asks the owner to check their email', async () => {
    const calls = mockPublicApi((call) =>
      call.url === '/auth/signup-options' ? ok(OPTIONS) : ok({ message: 'Check your email' }, 202),
    );
    const user = renderAt('/signup');
    await user.type(await screen.findByLabelText('Business name'), 'Bright Future Academy');
    await user.click(screen.getByRole('radio', { name: 'Education' }));
    expect(screen.getByText(/call the amount on won leads "Course fee"/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your name'), 'Priya Sharma');
    await user.type(screen.getByLabelText('Work email'), 'priya@brightfuture.example');
    await user.type(screen.getByLabelText('Mobile number'), '98100 12345');
    await user.type(screen.getByLabelText('Password'), 'Choose-a-password-1');
    await user.type(screen.getByLabelText('Confirm password'), 'Choose-a-password-1');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText('priya@brightfuture.example')).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/auth/signup')?.body).toEqual({
      businessName: 'Bright Future Academy',
      industry: 'education',
      name: 'Priya Sharma',
      email: 'priya@brightfuture.example',
      phone: '98100 12345',
      password: 'Choose-a-password-1',
      website: '',
    });
  });

  it('sends the link again: one request, and a failure is shown as an error', async () => {
    const replies = [
      fail(500, 'INTERNAL_ERROR', 'Something went wrong'),
      ok({ message: 'We have sent a new link.' }),
    ];
    const calls = mockPublicApi((call) => {
      if (call.url === '/auth/signup-options') return ok(OPTIONS);
      if (call.url === '/auth/signup') return ok({ message: 'Check your email' }, 202);
      const reply = replies.shift();
      if (!reply) throw new Error('unexpected extra request');
      return reply;
    });
    const resends = () => calls.filter((c) => c.url === '/auth/resend-verification');
    const user = renderAt('/signup');
    await user.type(await screen.findByLabelText('Business name'), 'Shield Co');
    await user.click(screen.getByRole('radio', { name: 'Insurance' }));
    await user.type(screen.getByLabelText('Your name'), 'Ravi');
    await user.type(screen.getByLabelText('Work email'), 'ravi@shield.example');
    await user.type(screen.getByLabelText('Mobile number'), '98100 12345');
    await user.type(screen.getByLabelText('Password'), 'Choose-a-password-1');
    await user.type(screen.getByLabelText('Confirm password'), 'Choose-a-password-1');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    const again = await screen.findByRole('button', { name: 'Send the link again' });
    expect(again).toBeEnabled();
    await user.click(again);
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(resends()).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Send the link again' }));
    expect(await screen.findByText('We have sent a new link.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(resends().map((c) => c.body)).toEqual([
      { email: 'ravi@shield.example' },
      { email: 'ravi@shield.example' },
    ]);
  });

  it('validates every field before calling the API, and hides the honeypot', async () => {
    const calls = mockPublicApi(() => ok(OPTIONS));
    const user = renderAt('/signup');
    await user.click(await screen.findByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Pick your industry')).toBeInTheDocument();
    expect(screen.getByText('Enter your name')).toBeInTheDocument();
    expect(screen.getByText('Enter a phone number')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/auth/signup')).toBe(false);
    // Not reachable by people: no accessible "Website" field.
    expect(screen.queryByRole('textbox', { name: 'Website' })).not.toBeInTheDocument();
  });

  it('shows field errors from the API under the fields', async () => {
    mockPublicApi((call) =>
      call.url === '/auth/signup-options'
        ? ok(OPTIONS)
        : fail(400, 'VALIDATION_ERROR', 'Validation failed', {
            phone: ['Must be a valid phone number'],
          }),
    );
    const user = renderAt('/signup');
    await user.type(await screen.findByLabelText('Business name'), 'Shield Co');
    await user.click(screen.getByRole('radio', { name: 'Insurance' }));
    await user.type(screen.getByLabelText('Your name'), 'Ravi');
    await user.type(screen.getByLabelText('Work email'), 'ravi@shield.example');
    await user.type(screen.getByLabelText('Mobile number'), '98100 12345');
    await user.type(screen.getByLabelText('Password'), 'Choose-a-password-1');
    await user.type(screen.getByLabelText('Confirm password'), 'Choose-a-password-1');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Must be a valid phone number')).toBeInTheDocument();
  });

  describe('confirming the password', () => {
    const STRONG = 'Choose-a-password-1';
    async function openForm() {
      const calls = mockPublicApi((call) =>
        call.url === '/auth/signup-options' ? ok(OPTIONS) : ok({ message: 'Check' }, 202),
      );
      const user = renderAt('/signup');
      const password = await screen.findByLabelText('Password');
      const confirm = screen.getByLabelText('Confirm password');
      const sent = () => calls.filter((c) => c.url === '/auth/signup');
      const fillTheRest = async () => {
        await user.type(screen.getByLabelText('Business name'), 'Shield Co');
        await user.click(screen.getByRole('radio', { name: 'Insurance' }));
        await user.type(screen.getByLabelText('Your name'), 'Ravi');
        await user.type(screen.getByLabelText('Work email'), 'ravi@shield.example');
        await user.type(screen.getByLabelText('Mobile number'), '98100 12345');
      };
      const submit = () => user.click(screen.getByRole('button', { name: 'Create account' }));
      return { user, password, confirm, sent, fillTheRest, submit };
    }

    it('is neutral when empty, red while different and green once equal', async () => {
      const { user, password, confirm } = await openForm();
      await user.type(password, STRONG);
      expect(screen.queryByText("Passwords don't match")).not.toBeInTheDocument();
      expect(screen.queryByText('Passwords match')).not.toBeInTheDocument();
      expect(confirm).toBeValid();

      await user.type(confirm, 'Choose');
      expect(screen.getByText("Passwords don't match")).toHaveClass('text-red-600');
      expect(confirm).toBeInvalid();

      await user.type(confirm, '-a-password-1');
      const match = screen.getByText('Passwords match');
      expect(match).toHaveClass('text-emerald-700');
      expect(match.querySelector('svg')).not.toBeNull();
      expect(screen.queryByText("Passwords don't match")).not.toBeInTheDocument();
      expect(confirm).toBeValid();

      // Changing the first field afterwards counts too.
      await user.type(password, 'x');
      expect(screen.getByText("Passwords don't match")).toBeInTheDocument();
    });

    it('sends nothing while they differ, then only the password', async () => {
      const { user, password, confirm, sent, fillTheRest, submit } = await openForm();
      await fillTheRest();
      await user.type(password, STRONG);
      await user.type(confirm, 'Choose-a-password-2');
      await submit();
      expect(screen.getByText("Passwords don't match")).toBeInTheDocument();
      expect(confirm).toHaveFocus();
      expect(sent()).toHaveLength(0);

      await user.clear(confirm);
      await user.type(confirm, STRONG);
      await submit();
      expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
      expect(sent()).toHaveLength(1);
      expect(sent()[0]?.body).toMatchObject({ password: STRONG });
      expect(sent()[0]?.body).not.toHaveProperty('confirmPassword');
    });

    it('asks for an empty confirmation', async () => {
      const { user, password, sent, fillTheRest, submit } = await openForm();
      await fillTheRest();
      await user.type(password, STRONG);
      await submit();
      expect(await screen.findByText('Confirm your password')).toBeInTheDocument();
      expect(sent()).toHaveLength(0);
    });

    it('shows and hides each field on its own', async () => {
      const { user, password, confirm } = await openForm();
      const [, second] = screen.getAllByRole('button', { name: 'Show password' });
      if (!second) throw new Error('no toggle for the confirmation');
      await user.click(second);
      expect(confirm).toHaveAttribute('type', 'text');
      expect(password).toHaveAttribute('type', 'password');
      await user.click(screen.getByRole('button', { name: 'Show password' }));
      await user.click(second);
      expect(confirm).toHaveAttribute('type', 'password');
      expect(password).toHaveAttribute('type', 'text');
    });
  });

  it('says so when sign-ups are closed', async () => {
    mockPublicApi(() => ok({ ...OPTIONS, open: false }));
    renderAt('/signup');
    expect(await screen.findByRole('heading', { name: 'Sign-ups are closed' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Business name')).not.toBeInTheDocument();
  });
});

describe('VerifyEmailPage', () => {
  it('confirms the email once and shows the approval steps', async () => {
    const calls = mockPublicApi(() => ok({ status: 'pending' }));
    window.location.hash = '#token=abcdefghijklmnopqrstuvwxyz';
    renderAt('/verify-email');
    expect(
      await screen.findByRole('heading', { name: 'Waiting for approval' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Approval by Scoop/)).toBeInTheDocument();
    await waitFor(() => {
      expect(calls.filter((c) => c.url === '/auth/verify-email')).toHaveLength(1);
    });
    expect(calls[0]?.body).toEqual({ token: 'abcdefghijklmnopqrstuvwxyz' });
  });

  it('sends the owner to log in when the business opens at once', async () => {
    mockPublicApi(() => ok({ status: 'active' }));
    window.location.hash = '#token=abcdefghijklmnopqrstuvwxyz';
    renderAt('/verify-email');
    expect(await screen.findByRole('heading', { name: 'Email confirmed' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
  });

  it('explains a used or expired link', async () => {
    mockPublicApi(() => fail(400, 'INVALID_REQUEST', 'This link is invalid or has expired'));
    window.location.hash = '#token=abcdefghijklmnopqrstuvwxyz';
    renderAt('/verify-email');
    expect(await screen.findByRole('heading', { name: 'Link not valid' })).toBeInTheDocument();
  });
});
