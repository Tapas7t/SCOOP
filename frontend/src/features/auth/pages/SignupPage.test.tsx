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
    await user.type(screen.getByLabelText('Password'), 'choose-a-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText('priya@brightfuture.example')).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/auth/signup')?.body).toEqual({
      businessName: 'Bright Future Academy',
      industry: 'education',
      name: 'Priya Sharma',
      email: 'priya@brightfuture.example',
      phone: '98100 12345',
      password: 'choose-a-password',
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
    await user.type(screen.getByLabelText('Password'), 'choose-a-password');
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
    await user.type(screen.getByLabelText('Mobile number'), '12345678');
    await user.type(screen.getByLabelText('Password'), 'choose-a-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Must be a valid phone number')).toBeInTheDocument();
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
