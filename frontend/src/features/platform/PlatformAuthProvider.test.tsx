// Signing out: at once in the browser, and on the server with the token being ended.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { platformClient } from '../../lib/api/platformClient';
import { platformTokenStore } from '../../lib/auth/tokenStore';
import { fakeAdapter, type FakeReply } from '../../test/axiosMock';
import { usePlatformAuth } from './platformAuthContext';
import { PlatformAuthProvider } from './PlatformAuthProvider';

const originalAdapter = platformClient.defaults.adapter;
afterEach(() => {
  platformClient.defaults.adapter = originalAdapter;
  platformTokenStore.clear();
});

function Panel() {
  const { admin, notice, login, logout } = usePlatformAuth();
  return (
    <>
      <p>{admin === null ? 'signed out' : 'signed in'}</p>
      <p>notice: {notice ?? 'none'}</p>
      <button onClick={() => void login('o@example.test', 'test-only-password', '123456')}>
        in
      </button>
      <button onClick={logout}>out</button>
    </>
  );
}

function setUp(answerLogout: () => FakeReply) {
  const logouts: unknown[] = [];
  let logins = 0;
  platformClient.defaults.adapter = fakeAdapter((config) => {
    if (config.url === '/platform/auth/logout') {
      logouts.push(config.headers.get('Authorization'));
      return answerLogout();
    }
    logins += 1;
    const accessToken = `token-${String(logins)}`;
    return { status: 200, data: { success: true, data: { accessToken, admin: { id: 'a' } } } };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlatformAuthProvider>
        <Panel />
      </PlatformAuthProvider>
    </QueryClientProvider>,
  );
  return logouts;
}

describe('platform owner sign-out', () => {
  it.each([
    ['accepts it', 200],
    ['had already ended the session', 401],
    ['has no such route yet', 404],
    ['fails', 500],
  ])('works, and stays signed out quietly, when the server %s', async (_name, status) => {
    const user = userEvent.setup();
    const logouts = setUp(() => ({ status, data: {} }));
    await user.click(screen.getByText('in'));
    await screen.findByText('signed in');
    await user.click(screen.getByText('out'));
    expect(screen.getByText('signed out')).toBeVisible();
    expect(platformTokenStore.get()).toBeNull();
    await waitFor(() => {
      expect(logouts).toEqual(['Bearer token-1']);
    });
    expect(screen.getByText('notice: none')).toBeVisible();
  });

  it('signing straight back in: the logout still ends the old token, not the new one', async () => {
    const user = userEvent.setup();
    const logouts = setUp(() => ({ status: 401, data: {} }));
    await user.click(screen.getByText('in'));
    await screen.findByText('signed in');
    await user.click(screen.getByText('out'));
    await user.click(screen.getByText('in'));
    await screen.findByText('signed in');
    expect(logouts).toEqual(['Bearer token-1']);
    expect(platformTokenStore.get()).toBe('token-2');
  });
});
