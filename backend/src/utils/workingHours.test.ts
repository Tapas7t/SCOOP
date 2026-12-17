import { describe, expect, it } from 'vitest';
import { addWorkingHours, type WorkingHours, workingMsBetween } from './workingHours.js';

// PRD SLA-4 defaults: Mon–Sat, 09:30–18:30, India time. 14 Dec 2026 is a Monday.
const HOURS: WorkingHours = { days: [1, 2, 3, 4, 5, 6], start: '09:30', end: '18:30' };
const IST = 'Asia/Kolkata';
const ist = (local: string) => new Date(`${local}:00+05:30`);
const H = 3_600_000;

describe('addWorkingHours', () => {
  it('adds plain hours inside one working day', () => {
    expect(addWorkingHours(ist('2026-12-14T10:00'), 4, HOURS, IST)).toEqual(
      ist('2026-12-14T14:00'),
    );
  });

  it('carries the rest over to the next morning after the evening close', () => {
    // 17:00 Monday: 1.5 h left today, 2.5 h from 09:30 Tuesday.
    expect(addWorkingHours(ist('2026-12-14T17:00'), 4, HOURS, IST)).toEqual(
      ist('2026-12-15T12:00'),
    );
  });

  it('starts counting at opening time for an evening or early-morning start', () => {
    expect(addWorkingHours(ist('2026-12-15T20:00'), 1, HOURS, IST)).toEqual(
      ist('2026-12-16T10:30'),
    );
    expect(addWorkingHours(ist('2026-12-16T07:00'), 1, HOURS, IST)).toEqual(
      ist('2026-12-16T10:30'),
    );
  });

  it('skips Sunday (a day off)', () => {
    // Saturday 17:30: 1 h on Saturday, Sunday off, 3 h on Monday.
    expect(addWorkingHours(ist('2026-12-19T17:30'), 4, HOURS, IST)).toEqual(
      ist('2026-12-21T12:30'),
    );
    expect(addWorkingHours(ist('2026-12-20T11:00'), 1, HOURS, IST)).toEqual(
      ist('2026-12-21T10:30'),
    );
  });

  it('ends exactly at closing time when the hours fit', () => {
    expect(addWorkingHours(ist('2026-12-14T09:30'), 9, HOURS, IST)).toEqual(
      ist('2026-12-14T18:30'),
    );
  });

  it('uses the business time zone', () => {
    // London in December is UTC+0: 17:00 + 2 h → 1.5 h today, 0.5 h tomorrow.
    const london = (local: string) => new Date(`${local}:00Z`);
    expect(addWorkingHours(london('2026-12-14T17:00'), 2, HOURS, 'Europe/London')).toEqual(
      london('2026-12-15T10:00'),
    );
  });

  it('falls back to clock time when no day or window is usable', () => {
    const from = ist('2026-12-14T10:00');
    const none = { ...HOURS, days: [] };
    const backwards = { ...HOURS, start: '18:00', end: '09:00' };
    expect(addWorkingHours(from, 3, none, IST).getTime()).toBe(from.getTime() + 3 * H);
    expect(addWorkingHours(from, 3, backwards, IST).getTime()).toBe(from.getTime() + 3 * H);
  });
});

describe('workingMsBetween', () => {
  it('counts only working time across an evening and a weekend', () => {
    // Fri 18:00 → Mon 10:00: 0.5 h Friday + 9 h Saturday + 0 Sunday + 0.5 h Monday.
    expect(workingMsBetween(ist('2026-12-18T18:00'), ist('2026-12-21T10:00'), HOURS, IST)).toBe(
      10 * H,
    );
  });

  it('is zero overnight, on Sunday and for a reversed range', () => {
    expect(workingMsBetween(ist('2026-12-14T19:00'), ist('2026-12-15T09:00'), HOURS, IST)).toBe(0);
    expect(workingMsBetween(ist('2026-12-20T09:00'), ist('2026-12-20T20:00'), HOURS, IST)).toBe(0);
    expect(workingMsBetween(ist('2026-12-15T12:00'), ist('2026-12-14T12:00'), HOURS, IST)).toBe(0);
  });

  it('agrees with addWorkingHours', () => {
    const from = ist('2026-12-19T16:45');
    const to = addWorkingHours(from, 7, HOURS, IST);
    expect(workingMsBetween(from, to, HOURS, IST)).toBe(7 * H);
  });
});
