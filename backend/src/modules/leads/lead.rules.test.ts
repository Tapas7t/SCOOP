import { describe, expect, it } from 'vitest';
import { notePreview, transitionError } from './lead.rules.js';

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

describe('notePreview', () => {
  it('folds whitespace into one line', () => {
    expect(notePreview('  a\n\n b\t c  ')).toBe('a b c');
  });
  it('keeps short notes whole', () => {
    expect(notePreview('x'.repeat(140))).toHaveLength(140);
  });
  it('cuts long notes at a word, or mid-word when there is no space late enough', () => {
    expect(notePreview('ab '.repeat(60))).toMatch(/^(ab )+ab…$/);
    const solid = notePreview('y'.repeat(300));
    expect(solid).toHaveLength(140);
    expect(solid.endsWith('…')).toBe(true);
  });
});
