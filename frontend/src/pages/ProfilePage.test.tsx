import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ok, renderPage } from '../test/renderPage';
import { ProfilePage } from './ProfilePage';

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const sessions = [
  {
    id: 's1',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36',
    ip: '10.0.0.1',
    createdAt: minutesAgo(600),
    lastUsedAt: minutesAgo(0),
    expiresAt: minutesAgo(-10_000),
    current: true,
  },
  {
    id: 's2',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Version/18.1 Mobile/15E148 Safari/604.1',
    ip: null,
    createdAt: minutesAgo(3000),
    lastUsedAt: minutesAgo(120),
    expiresAt: minutesAgo(-10_000),
    current: false,
  },
  {
    id: 's3',
    userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36',
    ip: null,
    createdAt: minutesAgo(5000),
    lastUsedAt: minutesAgo(2000),
    expiresAt: minutesAgo(-10_000),
    current: false,
  },
];

function renderProfile(role: 'admin' | 'agent', options: { demo?: boolean } = {}) {
  const base = role === 'admin' ? '/admin' : '/agent';
  return renderPage({
    ui: <ProfilePage />,
    path: `${base}/profile`,
    url: `${base}/profile`,
    role,
    ...(options.demo === undefined ? {} : { tenant: { demo: options.demo } }),
    handler: (call) => {
      if (call.url === '/auth/sessions') return ok(sessions);
      if (call.method === 'DELETE') return ok({ revoked: true });
      if (call.method === 'PATCH' && call.url === '/users/me') {
        const body = call.body as { phone?: string | null };
        if (body.phone === '98111 22200')
          return {
            status: 400,
            data: {
              success: false,
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Check the form',
                fields: { phone: ['Enter a valid phone number'] },
              },
            },
          };
        return ok({ name: 'Asha M', phone: '+919811122233' });
      }
      if (call.url === '/auth/forgot-password')
        return ok({ message: 'If that email is registered, a reset link is on its way.' });
      return { status: 404, data: { success: false, error: { code: 'NOT_FOUND', message: 'nf' } } };
    },
  });
}

describe('ProfilePage', () => {
  it('shows your details, devices and sections, and signs other devices out', async () => {
    const { calls, user } = renderProfile('admin');
    expect(screen.getByRole('heading', { name: 'My profile' })).toBeInTheDocument();
    expect(screen.getAllByText('Asha Admin').length).toBeGreaterThan(0);
    expect(
      within(screen.getByRole('navigation', { name: 'Profile sections' })).getByRole('link', {
        name: 'Account & security',
      }),
    ).toHaveAttribute('href', '/admin/profile#security');
    // Availability is for agents.
    expect(screen.queryByRole('heading', { name: 'Availability' })).not.toBeInTheDocument();

    expect(await screen.findByText('Chrome on Windows')).toBeInTheDocument();
    expect(screen.getByText('This device')).toBeInTheDocument();
    expect(screen.getByText('Safari on iPhone')).toBeInTheDocument();
    // The current device can't be signed out from here (that's Log out).
    expect(
      screen.queryByRole('button', { name: 'Sign out Chrome on Windows' }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sign out Safari on iPhone' }));
    await waitFor(() => {
      expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toEqual([
        '/auth/sessions/s2',
      ]);
    });

    await user.click(screen.getByRole('button', { name: 'Sign out all other devices' }));
    await waitFor(() => {
      expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toEqual([
        '/auth/sessions/s2',
        '/auth/sessions/s2',
        '/auth/sessions/s3',
      ]);
    });
  });

  it('hides signed-in devices in a demo business and never asks for them', async () => {
    for (const role of ['admin', 'agent'] as const) {
      const { calls } = renderProfile(role, { demo: true });
      expect(screen.getByRole('heading', { name: 'Account & security' })).toBeInTheDocument();
      expect(screen.getByText('Your password.')).toBeInTheDocument();
      // Let any query that would have started settle.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(screen.queryByText('Signed-in devices')).not.toBeInTheDocument();
      expect(screen.queryByText('Chrome on Windows')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Sign out/ })).not.toBeInTheDocument();
      expect(calls.some((c) => c.url.startsWith('/auth/sessions'))).toBe(false);
      cleanup();
    }
  });

  it('a real business (demo false) still lists its devices', async () => {
    const { calls } = renderProfile('agent', { demo: false });
    expect(await screen.findByText('Signed-in devices')).toBeInTheDocument();
    expect(await screen.findByText('Safari on iPhone')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/auth/sessions')).toBe(true);
  });

  it('emails a password reset link to your own address', async () => {
    const { calls, user } = renderProfile('agent');
    expect(screen.getByRole('heading', { name: 'Availability' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Email me a reset link' }));
    expect(
      await screen.findByText('If that email is registered, a reset link is on its way.'),
    ).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/auth/forgot-password')?.body).toEqual({
      email: 'agent@acme-realty.example',
    });
  });

  it('has a red Log out that asks first', async () => {
    const { user, auth } = renderProfile('agent');
    const button = screen.getByRole('button', { name: 'Log out' });
    expect(button.className).toContain('text-status-lost-text');
    await user.click(button);
    expect(screen.getByRole('alertdialog', { name: 'Log out of Scoop?' })).toBeInTheDocument();
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('edits your own name and phone, sending only what changed', async () => {
    const { calls, user, auth } = renderProfile('admin');
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByText(/only an admin can change it/)).toBeInTheDocument();
    const name = screen.getByLabelText('Name');
    expect(name).toHaveValue('Asha Admin');

    // A number that can't exist is caught before anything is sent.
    await user.type(screen.getByLabelText('Phone'), '12');
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    expect(
      await screen.findByText(/^Enter a valid phone number\. For another/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Phone')).toHaveFocus();

    // One the server refuses shows its message on the field and keeps the form open.
    await user.clear(screen.getByLabelText('Phone'));
    await user.type(screen.getByLabelText('Phone'), '98111 22200');
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    expect(await screen.findByText('Enter a valid phone number')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Phone'));
    await user.type(screen.getByLabelText('Phone'), '98111 22233');
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => {
      expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    });
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([
      { phone: '98111 22200' },
      { phone: '98111 22233' },
    ]);
    expect(auth.reloadUser).toHaveBeenCalled();
  });

  it('Cancel leaves your details as they were', async () => {
    const { calls, user } = renderProfile('agent');
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.clear(screen.getByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'Someone else');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getAllByText('Rahul Agent').length).toBeGreaterThan(0);
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });
});
