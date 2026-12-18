import { screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';
import { authValue, makeUser, renderWithAuth } from '../../test/renderWithAuth';
import type { AuthState } from './authContext';
import { RequireAuth, RequireRole } from './guards';

function LoginProbe() {
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '';
  return <p>login page (from {from})</p>;
}

function renderAt(path: string, state: AuthState) {
  return renderWithAuth(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<LoginProbe />} />
        <Route element={<RequireAuth />}>
          <Route path="/change-password" element={<p>change password page</p>} />
        </Route>
        <Route element={<RequireAuth />}>
          <Route element={<RequireRole roles={['admin']} />}>
            <Route path="/admin/*" element={<p>admin area</p>} />
          </Route>
          <Route element={<RequireRole roles={['agent']} />}>
            <Route path="/agent/*" element={<p>agent area</p>} />
          </Route>
        </Route>
      </Routes>
    </MemoryRouter>,
    authValue(state),
  );
}

describe('route guards', () => {
  it('shows a loading state while the session is restored', () => {
    renderAt('/admin', { status: 'loading', user: null });
    expect(screen.getByRole('status')).toHaveTextContent(/loading/i);
  });

  it('sends anonymous users to /login, remembering where they were going', () => {
    renderAt('/admin/leads?page=2', { status: 'anonymous', user: null });
    expect(screen.getByText('login page (from /admin/leads?page=2)')).toBeInTheDocument();
  });

  it('lets an admin into /admin', () => {
    renderAt('/admin', { status: 'authenticated', user: makeUser('admin') });
    expect(screen.getByText('admin area')).toBeInTheDocument();
  });

  it('sends an agent who opens /admin to /agent', () => {
    renderAt('/admin/team', { status: 'authenticated', user: makeUser('agent') });
    expect(screen.getByText('agent area')).toBeInTheDocument();
  });

  it('sends an admin who opens /agent to /admin', () => {
    renderAt('/agent', { status: 'authenticated', user: makeUser('admin') });
    expect(screen.getByText('admin area')).toBeInTheDocument();
  });

  it('holds a user on a temporary password at /change-password (TEAM-6)', () => {
    const user = { ...makeUser('agent'), mustChangePassword: true };
    renderAt('/agent', { status: 'authenticated', user });
    expect(screen.getByText('change password page')).toBeInTheDocument();
  });
});
