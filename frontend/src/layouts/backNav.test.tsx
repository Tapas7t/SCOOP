import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { backTarget, recordVisit, resetVisits } from './backNav';
import { SectionBack } from './SectionBack';

beforeEach(() => {
  sessionStorage.clear();
  resetVisits();
});

describe('backTarget', () => {
  it('shows nothing on the home pages', () => {
    expect(backTarget('/admin')).toBeNull();
    expect(backTarget('/agent')).toBeNull();
  });

  it('falls back to the parent page when nothing was visited', () => {
    expect(backTarget('/admin/leads')).toEqual({ to: '/admin', label: 'Dashboard' });
    expect(backTarget('/admin/team/abc')).toEqual({ to: '/admin/team', label: 'Team' });
    expect(backTarget('/agent/leads/l1')).toEqual({ to: '/agent', label: 'My leads' });
  });

  it('returns to the parent you came from, with its filters, minus an open drawer', () => {
    recordVisit('/agent', '?tab=open');
    recordVisit('/agent/follow-ups', '');
    expect(backTarget('/agent/leads/l1')).toEqual({ to: '/agent/follow-ups', label: 'Follow-ups' });

    recordVisit('/agent', '?tab=closed');
    expect(backTarget('/agent/leads/l1')).toEqual({ to: '/agent?tab=closed', label: 'My leads' });

    recordVisit('/admin/team/abc', '?from=2026-01-01&to=2026-01-31');
    expect(backTarget('/admin/leads')).toEqual({
      to: '/admin/team/abc?from=2026-01-01&to=2026-01-31',
      label: 'Agent',
    });

    recordVisit('/admin/leads', '?status=won&lead=l9');
    expect(backTarget('/admin/notifications')).toEqual({
      to: '/admin/leads?status=won',
      label: 'Leads',
    });
  });

  it('never bounces between two pages', () => {
    recordVisit('/admin/team', '');
    recordVisit('/admin/team/abc', '');
    recordVisit('/admin/leads', '');
    // Leads → Agent, but Agent → Team (Leads is not a parent of an agent's page).
    expect(backTarget('/admin/leads')?.label).toBe('Agent');
    expect(backTarget('/admin/team/abc')?.label).toBe('Team');
  });
});

describe('SectionBack', () => {
  it('appears below the home page and takes you back with your filters', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/agent?tab=open']}>
        <SectionBack />
        <Routes>
          <Route path="/agent" element={<Link to="/agent/leads/l1">Open lead</Link>} />
          <Route path="/agent/leads/:id" element={<p>Lead page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('navigation', { name: 'Back' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Open lead' }));
    expect(screen.getByText('Lead page')).toBeInTheDocument();
    const back = screen.getByRole('link', { name: 'Back to My leads' });
    expect(back).toHaveAttribute('href', '/agent?tab=open');

    await user.click(back);
    expect(screen.getByRole('link', { name: 'Open lead' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Back' })).not.toBeInTheDocument();
  });
});
