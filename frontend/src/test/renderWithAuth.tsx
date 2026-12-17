import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { AuthContext, type AuthContextValue, type AuthState } from '../features/auth/authContext';
import type { CurrentUser, UserRole } from '../features/auth/types';

export function makeUser(role: UserRole): CurrentUser {
  return {
    _id: 'u1',
    tenantId: 't1',
    name: role === 'admin' ? 'Asha Admin' : 'Rahul Agent',
    email: `${role}@acme-realty.example`,
    phone: null,
    role,
    status: 'active',
    availability: 'available',
    leadCap: null,
    emailPrefs: { followUpReminders: true, dailyDigest: true },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    tenant: {
      id: 't1',
      name: 'Acme Realty',
      slug: 'acme-realty',
      timezone: 'Asia/Kolkata',
      country: 'IN',
      currency: 'INR',
      lostReasons: ['Price', 'No response', 'Other'],
      leadSources: [],
    },
  };
}

export function authValue(
  state: AuthState,
  overrides: Partial<AuthContextValue> = {},
): AuthContextValue {
  return {
    state,
    notice: null,
    login: vi.fn<AuthContextValue['login']>(),
    logout: vi.fn<AuthContextValue['logout']>(),
    reloadUser: vi.fn<AuthContextValue['reloadUser']>(),
    ...overrides,
  };
}

export function renderWithAuth(ui: ReactNode, value: AuthContextValue) {
  return render(<AuthContext.Provider value={value}>{ui}</AuthContext.Provider>);
}
