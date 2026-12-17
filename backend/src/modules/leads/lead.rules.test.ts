import { describe, expect, it } from 'vitest';
import { transitionError } from './lead.rules.js';

describe('lead status transitions', () => {
  it.each([
    ['new', 'contacted'],
    ['contacted', 'qualified'],
    ['contacted', 'won'],
    ['contacted', 'lost'],
    ['qualified', 'won'],
    ['qualified', 'lost'],
  ] as const)('%s → %s is allowed for agents', (from, to) => {
    expect(transitionError(from, to, 'agent')).toBeNull();
  });

  it.each([
    ['new', 'qualified'],
    ['new', 'won'],
    ['new', 'lost'],
    ['qualified', 'contacted'],
    ['won', 'lost'],
    ['lost', 'qualified'],
    ['contacted', 'contacted'],
  ] as const)('%s → %s is refused', (from, to) => {
    expect(transitionError(from, to, 'admin')).not.toBeNull();
  });

  it('only admins reopen a closed lead (to Contacted)', () => {
    expect(transitionError('won', 'contacted', 'admin')).toBeNull();
    expect(transitionError('lost', 'contacted', 'admin')).toBeNull();
    expect(transitionError('lost', 'contacted', 'agent')).toMatch(/only an admin/i);
  });
});
