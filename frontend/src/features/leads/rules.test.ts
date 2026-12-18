import { describe, expect, it } from 'vitest';
import { describeActivity } from './describeActivity';
import { isRecentNote, nextStatuses } from './rules';
import type { Activity } from './types';

describe('lead rules (client copy)', () => {
  it('offers only allowed moves', () => {
    expect(nextStatuses('new', 'agent')).toEqual(['contacted']);
    expect(nextStatuses('contacted', 'agent')).toEqual(['qualified', 'won', 'lost']);
    expect(nextStatuses('qualified', 'agent')).toEqual(['won', 'lost']);
    expect(nextStatuses('won', 'agent')).toEqual([]);
    expect(nextStatuses('lost', 'admin')).toEqual(['contacted']);
  });
});

describe('isRecentNote', () => {
  it('is true for notes from the last 24 hours only', () => {
    const now = Date.parse('2026-12-18T12:00:00.000Z');
    expect(isRecentNote('2026-12-18T11:00:00.000Z', now)).toBe(true);
    expect(isRecentNote('2026-12-17T12:00:01.000Z', now)).toBe(true);
    expect(isRecentNote('2026-12-17T12:00:00.000Z', now)).toBe(false);
  });
});

describe('describeActivity', () => {
  const base: Activity = {
    id: 'a1',
    type: 'call',
    payload: {},
    actor: { id: 'u1', name: 'Rahul' },
    fromUser: null,
    toUser: null,
    noteDeletedBy: null,
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  it('describes the main activity types', () => {
    expect(describeActivity({ ...base, payload: { outcome: 'busy' } })).toBe('Rahul called: Busy');
    expect(
      describeActivity({
        ...base,
        type: 'status_changed',
        payload: { from: 'new', to: 'contacted', automatic: true },
      }),
    ).toBe('Status moved New → Contacted after the first contact');
    expect(
      describeActivity({
        ...base,
        type: 'status_changed',
        payload: { from: 'contacted', to: 'won', wonValue: 2_500_000 },
      }),
    ).toBe('Rahul changed status Contacted → Won: ₹25,000');
    expect(
      describeActivity({
        ...base,
        type: 'reassigned',
        actor: null,
        fromUser: { id: 'x', name: 'Imran' },
        toUser: { id: 'y', name: 'Priya' },
        payload: { reason: 'user_deactivated' },
      }),
    ).toBe('Scoop moved it from Imran to Priya (agent deactivated)');
  });
});
