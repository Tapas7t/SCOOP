// The live checklist, the match message and the eye buttons, on the real reset-password form.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authValue } from '../../test/renderWithAuth';
import * as authApi from './api';
import { AuthContext } from './authContext';
import { NewPasswordField } from './NewPasswordFields';
import { ResetPasswordPage } from './pages/ResetPasswordPage';

const STRONG = 'Correct-horse-9';

function renderReset() {
  window.history.replaceState(null, '', `/reset-password#token=${'t'.repeat(43)}`);
  const reset = vi.spyOn(authApi, 'resetPassword').mockResolvedValue();
  render(
    <AuthContext.Provider value={authValue({ status: 'anonymous', user: null })}>
      <MemoryRouter initialEntries={['/reset-password']}>
        <ResetPasswordPage />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return {
    reset,
    user: userEvent.setup(),
    password: screen.getByLabelText('New password'),
    confirm: screen.getByLabelText('Confirm password'),
  };
}

const metRules = () =>
  within(screen.getByRole('list', { name: 'Password requirements' }))
    .getAllByRole('listitem')
    .filter((li) => li.dataset.met === 'true')
    .map((li) => li.textContent.replace(' (done)', ''));

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.classList.remove('dark');
});

describe('password checklist', () => {
  it('ticks each rule as it is typed, and unticks it when it stops being true', async () => {
    const { user, password } = renderReset();
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    expect(metRules()).toEqual([]);

    await user.type(password, 'a');
    expect(metRules()).toEqual(['One lowercase letter', 'No spaces']);
    await user.type(password, 'B');
    expect(metRules()).toContain('One uppercase letter');
    await user.type(password, '3');
    expect(metRules()).toContain('One number');
    await user.type(password, '!');
    expect(metRules()).toContain('One special character');
    expect(metRules()).not.toContain('At least 12 characters');
    await user.type(password, 'aaaaaaaa');
    expect(metRules()).toHaveLength(6);
    await user.type(password, ' ');
    expect(metRules()).not.toContain('No spaces');
  });

  it('turns met rules green', async () => {
    const { user, password } = renderReset();
    const item = screen.getByText('One number').closest('li');
    expect(item).toHaveClass('text-gray-500');
    await user.type(password, '1');
    expect(item).toHaveClass('text-emerald-700');
  });
});

describe('confirming the password', () => {
  it('says nothing for two empty fields, then whether they match', async () => {
    const { user, password, confirm } = renderReset();
    expect(screen.queryByText('Passwords match')).not.toBeInTheDocument();
    await user.type(password, STRONG);
    await user.type(confirm, 'Correct');
    expect(screen.getByText("Passwords don't match")).toBeInTheDocument();
    await user.type(confirm, '-horse-9');
    expect(screen.getByText('Passwords match')).toBeInTheDocument();
  });

  it('refuses to submit a mismatch, then submits exactly what was typed', async () => {
    const { user, password, confirm, reset } = renderReset();
    await user.type(password, STRONG);
    await user.type(confirm, 'Correct-horse-8');
    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText("Passwords don't match")).toBeInTheDocument();
    expect(confirm).toHaveFocus();
    expect(reset).not.toHaveBeenCalled();

    await user.clear(confirm);
    await user.type(confirm, STRONG);
    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(reset).toHaveBeenCalledExactlyOnceWith({ token: 't'.repeat(43), password: STRONG });
  });
});

describe('show and hide', () => {
  it.each(['light', 'dark'])('works separately for each field (%s theme)', async (theme) => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const { user, password, confirm } = renderReset();
    expect(password).toHaveAttribute('type', 'password');
    expect(confirm).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('autocomplete', 'new-password');

    const [first] = screen.getAllByRole('button', { name: 'Show password' });
    if (!first) throw new Error('no toggle');
    await user.click(first);
    expect(password).toHaveAttribute('type', 'text');
    expect(confirm).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password).toHaveAttribute('type', 'password');
    expect(screen.getAllByRole('button', { name: 'Show password' })).toHaveLength(2);
  });

  it('keeps the cursor in the field, so no error shows while still typing', async () => {
    const { user, password } = renderReset();
    await user.type(password, 'Example9');
    const [toggle] = screen.getAllByRole('button', { name: 'Show password' });
    if (!toggle) throw new Error('no toggle');
    await user.click(toggle);
    expect(password).toHaveFocus();
    expect(screen.queryByText('Use at least 12 characters')).not.toBeInTheDocument();
  });

  it('ties the checklist and the error to the input for screen readers', () => {
    function Harness() {
      const [value, setValue] = useState('');
      return (
        <NewPasswordField
          label="Password"
          typed={value}
          error="Enter a password"
          onChange={(e) => {
            setValue(e.target.value);
          }}
        />
      );
    }
    render(<Harness />);
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAccessibleDescription(/Enter a password.*At least 12 characters/);
    expect(input).toBeInvalid();
  });
});
