import { fireEvent, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { authValue, makeUser, renderWithAuth } from '../../test/renderWithAuth';
import { LandingPage } from './LandingPage';

function renderLanding(status: 'anonymous' | 'admin' | 'agent') {
  const auth =
    status === 'anonymous'
      ? authValue({ status: 'anonymous', user: null })
      : authValue({ status: 'authenticated', user: makeUser(status) });

  return renderWithAuth(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/admin" element={<p>admin home</p>} />
        <Route path="/agent" element={<p>agent home</p>} />
        <Route path="/login" element={<p>login page</p>} />
        <Route path="/signup" element={<p>signup page</p>} />
      </Routes>
    </MemoryRouter>,
    auth,
  );
}

describe('LandingPage', () => {
  it('renders the Scoop hero and real UI screenshots for anonymous visitors', () => {
    renderLanding('anonymous');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      /turn incoming leads into tracked follow-ups/i,
    );
    expect(screen.getAllByRole('link', { name: /create workspace/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: /sign in/i }).length).toBeGreaterThan(0);
    expect(screen.getByAltText(/scoop sales agent my leads workspace/i)).toBeInTheDocument();
    expect(screen.getByAltText(/actual scoop admin dashboard/i)).toBeInTheDocument();
  });

  it('redirects authenticated admins from / to /admin', () => {
    renderLanding('admin');
    expect(screen.getByText('admin home')).toBeInTheDocument();
  });

  it('redirects authenticated agents from / to /agent', () => {
    renderLanding('agent');
    expect(screen.getByText('agent home')).toBeInTheDocument();
  });

  it('supports interactive workflow controls and FAQ accordion', () => {
    renderLanding('anonymous');

    // Row 02: Route sample lead
    fireEvent.click(screen.getByRole('button', { name: /route sample lead/i }));
    expect(screen.getByText(/3 left/i)).toBeInTheDocument();

    // Row 03: Simulate Call log
    fireEvent.click(screen.getByRole('button', { name: /simulate call/i }));
    expect(screen.getByText(/sample call outcome "interested" recorded/i)).toBeInTheDocument();

    // FAQ toggle
    fireEvent.click(
      screen.getByRole('button', { name: /what roles does scoop support\?/i }),
    );
    expect(screen.getByText(/platform owner \(\/platform/i)).toBeInTheDocument();
  });
});
