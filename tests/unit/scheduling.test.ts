import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import {
  generateCandidates,
  isCandidateBookable,
} from '../../lib/domain/scheduling/candidates';
import { buildOccupiedInterval } from '../../lib/domain/scheduling/occupied';
import {
  addElapsedMinutes,
  ceilToGranularity,
  instantToZonedParts,
  materialiseWindow,
  resolveWallTime,
  weekdayOf,
} from '../../lib/domain/scheduling/time';
import type {
  Candidate,
  GenerateCandidatesInput,
  MaterialisedWindow,
} from '../../lib/domain/scheduling/types';

// Pure legs of matrix §3 (sched-01..18, sched-dst-01..05,
// sched-notice-01/02, sched-tz-02). Database legs (parallel
// transactions, reschedule rollback, per-client assert, SQL
// busy/time-off unions) belong to the M3/M4 integration suites.

const STAFF = 'staff-1';

function mustWindow(
  date: string,
  startTime: string,
  endTime: string,
  timeZone = 'UTC',
): MaterialisedWindow {
  const window = materialiseWindow({ date, startTime, endTime, timeZone });
  if (!window) {
    throw new Error(`expected a window for ${date} ${startTime}-${endTime}`);
  }
  return window;
}

function generateFor(
  window: MaterialisedWindow,
  overrides: Partial<GenerateCandidatesInput> = {},
): Candidate[] {
  return generateCandidates({
    windows: [window],
    busyByStaff: new Map(),
    requiredResourceBusy: [],
    staffProfileId: STAFF,
    durationMinutes: 45,
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    granularityMinutes: 15,
    nowInstant: '2026-06-01T00:00:00Z',
    minNoticeMinutes: 0,
    maxAdvanceDays: 365,
    timeZone: 'UTC',
    ...overrides,
  });
}

function ns(instantISO: string): bigint {
  return Temporal.Instant.from(instantISO).epochNanoseconds;
}

function expectInstant(actual: string, expected: string): void {
  expect(ns(actual)).toBe(ns(expected));
}

function elapsedMinutes(from: string, to: string): number {
  return Number((ns(to) - ns(from)) / 60_000_000_000n);
}

function startHours(candidates: Candidate[], timeZone: string): number[] {
  return candidates.map(
    (candidate) => instantToZonedParts(candidate.startAt, timeZone).hour,
  );
}

describe('sched-18: time helpers', () => {
  it('weekdayOf converts Temporal 1..7 to Postgres dow 0..6', () => {
    expect(weekdayOf('2026-03-08')).toBe(0);
    expect(weekdayOf('2026-06-15')).toBe(1);
    expect(weekdayOf('2026-06-13')).toBe(6);
  });

  it('ceilToGranularity steps elapsed minutes from the anchor', () => {
    const anchor = '2026-06-15T09:00:00Z';
    expectInstant(
      ceilToGranularity('2026-06-15T09:07:00Z', 15, anchor),
      '2026-06-15T09:15:00Z',
    );
    expectInstant(
      ceilToGranularity('2026-06-15T09:15:00Z', 15, anchor),
      '2026-06-15T09:15:00Z',
    );
    expectInstant(
      ceilToGranularity('2026-06-15T08:00:00Z', 15, anchor),
      anchor,
    );
    expectInstant(
      ceilToGranularity('2026-06-15T09:15:30Z', 15, anchor),
      '2026-06-15T09:30:00Z',
    );
  });

  it('materialiseWindow returns null for an empty window', () => {
    expect(
      materialiseWindow({
        date: '2026-06-15',
        startTime: '17:00',
        endTime: '09:00',
        timeZone: 'UTC',
      }),
    ).toBeNull();
    expect(
      materialiseWindow({
        date: '2026-06-15',
        startTime: '09:00',
        endTime: '09:00',
        timeZone: 'UTC',
      }),
    ).toBeNull();
  });
});

describe('sched-01: simple day', () => {
  it('09:00-17:00, 45 minutes, granularity 15 gives 30 starts', () => {
    const window = mustWindow(
      '2026-06-15',
      '09:00',
      '17:00',
      'America/New_York',
    );
    const candidates = generateFor(window, {
      timeZone: 'America/New_York',
    });
    expect(candidates).toHaveLength(30);
    expectInstant(candidates[0].startAt, '2026-06-15T13:00:00Z');
    expectInstant(candidates[0].occupiedStartAt, '2026-06-15T13:00:00Z');
    expectInstant(candidates[1].startAt, '2026-06-15T13:15:00Z');
    expectInstant(
      candidates[candidates.length - 1].startAt,
      '2026-06-15T20:15:00Z',
    );
    expectInstant(
      candidates[candidates.length - 1].occupiedEndAt,
      '2026-06-15T21:00:00Z',
    );
    expect(
      elapsedMinutes(
        candidates[0].startAt,
        candidates[candidates.length - 1].startAt,
      ),
    ).toBe(435);
  });
});

describe('sched-02: buffers and back-to-back bookings', () => {
  const busy = [
    {
      startAt: '2026-06-15T08:45:00Z',
      endAt: '2026-06-15T10:00:00Z',
    },
  ];

  it('buildOccupiedInterval pads both sides and includes add-ons', () => {
    const occupied = buildOccupiedInterval({
      startAt: '2026-06-15T09:00:00Z',
      durationMinutes: 45,
      bufferBeforeMinutes: 15,
      bufferAfterMinutes: 15,
    });
    expectInstant(occupied.occupiedStartAt, '2026-06-15T08:45:00Z');
    expectInstant(occupied.endAt, '2026-06-15T09:45:00Z');
    expectInstant(occupied.occupiedEndAt, '2026-06-15T10:00:00Z');

    const withAddon = buildOccupiedInterval({
      startAt: '2026-06-15T09:00:00Z',
      durationMinutes: 45,
      bufferBeforeMinutes: 15,
      bufferAfterMinutes: 15,
      addonDurationMinutes: 30,
    });
    expectInstant(withAddon.endAt, '2026-06-15T10:15:00Z');
    expectInstant(withAddon.occupiedEndAt, '2026-06-15T10:30:00Z');
  });

  it('the next display start is 75 minutes after the first', () => {
    const window = mustWindow('2026-06-15', '09:00', '17:00');
    const candidates = generateFor(window, {
      busyByStaff: new Map([[STAFF, busy]]),
      bufferBeforeMinutes: 15,
      bufferAfterMinutes: 15,
    });
    expectInstant(candidates[0].startAt, '2026-06-15T10:15:00Z');
    expectInstant(candidates[0].occupiedStartAt, '2026-06-15T10:00:00Z');
    expect(elapsedMinutes('2026-06-15T09:00:00Z', candidates[0].startAt)).toBe(
      75,
    );
    expect(candidates).toHaveLength(24);
    for (const candidate of candidates) {
      expect(isCandidateBookable(candidate, busy, [])).toBe(true);
    }
  });

  it('predicate allows touching intervals and rejects overlap', () => {
    expect(
      isCandidateBookable(
        {
          occupiedStartAt: '2026-06-15T10:00:00Z',
          occupiedEndAt: '2026-06-15T11:15:00Z',
        },
        busy,
        [],
      ),
    ).toBe(true);
    expect(
      isCandidateBookable(
        {
          occupiedStartAt: '2026-06-15T09:45:00Z',
          occupiedEndAt: '2026-06-15T11:00:00Z',
        },
        busy,
        [],
      ),
    ).toBe(false);
  });
});

describe('sched-03: existing appointment in the middle', () => {
  it('candidates split around the busy interval', () => {
    const window = mustWindow('2026-06-15', '09:00', '17:00');
    const candidates = generateFor(window, {
      busyByStaff: new Map([
        [
          STAFF,
          [{ startAt: '2026-06-15T12:00:00Z', endAt: '2026-06-15T13:00:00Z' }],
        ],
      ]),
      durationMinutes: 60,
      granularityMinutes: 60,
    });
    expect(startHours(candidates, 'UTC')).toEqual([9, 10, 11, 13, 14, 15, 16]);
  });
});

describe('sched-04/05: resources', () => {
  const window = mustWindow('2026-06-15', '09:00', '17:00');
  const roomBusy = [
    { startAt: '2026-06-15T12:00:00Z', endAt: '2026-06-15T13:00:00Z' },
  ];

  it('sched-04: a required resource occupied elsewhere removes slots', () => {
    const candidates = generateFor(window, {
      requiredResourceBusy: roomBusy,
      durationMinutes: 60,
      granularityMinutes: 60,
    });
    expect(startHours(candidates, 'UTC')).toEqual([9, 10, 11, 13, 14, 15, 16]);
  });

  it('sched-05: an optional resource never filters (caller omits it)', () => {
    const candidates = generateFor(window, {
      requiredResourceBusy: [],
      durationMinutes: 60,
      granularityMinutes: 60,
    });
    expect(startHours(candidates, 'UTC')).toEqual([
      9, 10, 11, 12, 13, 14, 15, 16,
    ]);
  });
});

describe('sched-09: midnight-crossing wholly-inside rule', () => {
  it('120 minutes in 20:00-23:00 has its last start at 21:00', () => {
    const window = mustWindow('2026-06-15', '20:00', '23:00');
    const candidates = generateFor(window, {
      durationMinutes: 120,
      granularityMinutes: 60,
    });
    expect(startHours(candidates, 'UTC')).toEqual([20, 21]);
    expectInstant(
      candidates[candidates.length - 1].occupiedEndAt,
      '2026-06-15T23:00:00Z',
    );

    const longOnly = generateFor(window, {
      durationMinutes: 180,
      granularityMinutes: 60,
    });
    expect(startHours(longOnly, 'UTC')).toEqual([20]);
  });
});

describe('sched-10/11: busy-set removals (generation legs)', () => {
  const window = mustWindow('2026-06-15', '09:00', '17:00');
  const base = { durationMinutes: 60, granularityMinutes: 60 };

  it('sched-10: a morning busy block (time-off union) removes its slots', () => {
    const candidates = generateFor(window, {
      ...base,
      busyByStaff: new Map([
        [
          STAFF,
          [{ startAt: '2026-06-15T09:00:00Z', endAt: '2026-06-15T12:00:00Z' }],
        ],
      ]),
    });
    expect(startHours(candidates, 'UTC')).toEqual([12, 13, 14, 15, 16]);
  });

  it('sched-11: another session hold removes; own hold is not passed in', () => {
    const held = generateFor(window, {
      ...base,
      busyByStaff: new Map([
        [
          STAFF,
          [{ startAt: '2026-06-15T10:00:00Z', endAt: '2026-06-15T11:00:00Z' }],
        ],
      ]),
    });
    expect(startHours(held, 'UTC')).toEqual([9, 11, 12, 13, 14, 15, 16]);

    const own = generateFor(window, base);
    expect(startHours(own, 'UTC')).toContain(10);
  });
});

describe('sched-notice-01/02: notice and advance filters', () => {
  it('sched-12 / sched-notice-01: 120 minutes notice from 09:00', () => {
    const window = mustWindow('2026-06-15', '09:00', '17:00');
    const candidates = generateFor(window, {
      nowInstant: '2026-06-15T09:00:00Z',
      minNoticeMinutes: 120,
    });
    expectInstant(candidates[0].startAt, '2026-06-15T11:00:00Z');
    expect(candidates).toHaveLength(22);
  });

  it('sched-13 / sched-notice-02: nothing beyond 60 days advance', () => {
    const base = {
      nowInstant: '2026-06-01T09:00:00Z',
      maxAdvanceDays: 60,
    };
    const edge = generateFor(mustWindow('2026-07-31', '09:00', '17:00'), base);
    expect(edge.length).toBeGreaterThan(0);
    expectInstant(edge[0].startAt, '2026-07-31T09:00:00Z');

    const beyond = generateFor(
      mustWindow('2026-08-01', '09:00', '17:00'),
      base,
    );
    expect(beyond).toEqual([]);
  });
});

describe('sched-limit-01 generation leg and sched-14', () => {
  it('staff daily cap blocks generation only when already reached', () => {
    const window = mustWindow('2026-06-15', '09:00', '17:00');
    const base = { durationMinutes: 60, granularityMinutes: 60 };
    expect(
      generateFor(window, {
        ...base,
        dailyCount: 1,
        maxDailyAppointments: 1,
      }),
    ).toEqual([]);
    expect(
      generateFor(window, {
        ...base,
        dailyCount: 0,
        maxDailyAppointments: 1,
      }).length,
    ).toBe(8);
    expect(
      generateFor(window, {
        ...base,
        dailyCount: 99,
        maxDailyAppointments: null,
      }).length,
    ).toBe(8);
    // The per-client variant of this row is assert-only (Ruling 9)
    // and is proven by the M3 integration suite, not here.
  });
});

describe('sched-tz-02 and sched-17: location zone authority', () => {
  it('the same instant displays differently per zone', () => {
    const instant = '2026-06-15T13:00:00Z';
    const newYork = instantToZonedParts(instant, 'America/New_York');
    const manila = instantToZonedParts(instant, 'Asia/Manila');
    expect(newYork).toMatchObject({ date: '2026-06-15', hour: 9 });
    expect(manila).toMatchObject({ date: '2026-06-15', hour: 21 });
  });

  it('the same wall rule materialises per location zone, not tenant zone', () => {
    const manila = mustWindow('2026-06-15', '09:00', '17:00', 'Asia/Manila');
    const newYork = mustWindow(
      '2026-06-15',
      '09:00',
      '17:00',
      'America/New_York',
    );
    expectInstant(manila.startInstant, '2026-06-15T01:00:00Z');
    expectInstant(newYork.startInstant, '2026-06-15T13:00:00Z');
  });

  it('max-advance local math uses the supplied zone only', () => {
    const nowInstant = '2026-06-01T02:00:00Z';
    const base = {
      nowInstant,
      maxAdvanceDays: 1,
      durationMinutes: 60,
      granularityMinutes: 60,
    };
    const newYork = generateFor(
      mustWindow('2026-06-02', '09:00', '10:00', 'America/New_York'),
      { ...base, timeZone: 'America/New_York' },
    );
    expect(newYork).toEqual([]);

    const manila = generateFor(
      mustWindow('2026-06-02', '09:00', '10:00', 'Asia/Manila'),
      { ...base, timeZone: 'Asia/Manila' },
    );
    expect(manila).toHaveLength(1);
    expectInstant(manila[0].startAt, '2026-06-02T01:00:00Z');
  });
});

describe('sched-06 / sched-dst-01: spring forward', () => {
  const zone = 'America/New_York';

  it('a rule starting in the gap clamps to the transition edge', () => {
    const window = mustWindow('2026-03-08', '02:00', '04:00', zone);
    expectInstant(window.startInstant, '2026-03-08T07:00:00Z');
    expectInstant(window.endInstant, '2026-03-08T08:00:00Z');
    expect(window.dstAmbiguous).toBe(false);
    expect(instantToZonedParts(window.startInstant, zone)).toMatchObject({
      date: '2026-03-08',
      hour: 3,
      minute: 0,
    });

    const resolved = resolveWallTime('2026-03-08', '02:30', zone);
    expect(resolved.inGap).toBe(true);
    expect(resolved.dstAmbiguous).toBe(false);
    expectInstant(resolved.instant, '2026-03-08T07:00:00Z');
  });

  it('an end in the gap clamps to the edge; a rule wholly in the gap is empty', () => {
    const window = mustWindow('2026-03-08', '00:00', '02:30', zone);
    expectInstant(window.startInstant, '2026-03-08T05:00:00Z');
    expectInstant(window.endInstant, '2026-03-08T07:00:00Z');
    expect(
      materialiseWindow({
        date: '2026-03-08',
        startTime: '02:00',
        endTime: '02:30',
        timeZone: zone,
      }),
    ).toBeNull();
  });

  it('no candidate begins in the gap for a 01:00-04:00 rule', () => {
    const window = mustWindow('2026-03-08', '01:00', '04:00', zone);
    expectInstant(window.startInstant, '2026-03-08T06:00:00Z');
    expectInstant(window.endInstant, '2026-03-08T08:00:00Z');
    expect(elapsedMinutes(window.startInstant, window.endInstant)).toBe(120);

    const candidates = generateFor(window, {
      timeZone: zone,
      nowInstant: '2026-03-01T00:00:00Z',
      durationMinutes: 60,
      granularityMinutes: 60,
    });
    expect(startHours(candidates, zone)).toEqual([1, 3]);
    expectInstant(candidates[0].startAt, '2026-03-08T06:00:00Z');
    expectInstant(candidates[1].startAt, '2026-03-08T07:00:00Z');
    for (const candidate of candidates) {
      const parts = instantToZonedParts(candidate.startAt, zone);
      expect(resolveWallTime(parts.date, parts.time, zone).inGap).toBe(false);
    }
  });
});

describe('sched-07 / sched-dst-02: fall back', () => {
  const zone = 'America/New_York';

  it('the earlier occurrence is chosen and flagged ambiguous', () => {
    const resolved = resolveWallTime('2026-11-01', '01:30', zone);
    expect(resolved.dstAmbiguous).toBe(true);
    expect(resolved.inGap).toBe(false);
    expectInstant(resolved.instant, '2026-11-01T05:30:00Z');

    const startAmbiguous = mustWindow('2026-11-01', '01:30', '03:00', zone);
    expectInstant(startAmbiguous.startInstant, '2026-11-01T05:30:00Z');
    expectInstant(startAmbiguous.endInstant, '2026-11-01T08:00:00Z');
    expect(startAmbiguous.dstAmbiguous).toBe(true);

    const endAmbiguous = mustWindow('2026-11-01', '00:00', '01:30', zone);
    expectInstant(endAmbiguous.startInstant, '2026-11-01T04:00:00Z');
    expectInstant(endAmbiguous.endInstant, '2026-11-01T05:30:00Z');
    expect(endAmbiguous.dstAmbiguous).toBe(true);
  });

  it('a 00:00-03:00 rule spans the overlap with unambiguous endpoints', () => {
    const window = mustWindow('2026-11-01', '00:00', '03:00', zone);
    expectInstant(window.startInstant, '2026-11-01T04:00:00Z');
    expectInstant(window.endInstant, '2026-11-01T08:00:00Z');
    expect(elapsedMinutes(window.startInstant, window.endInstant)).toBe(240);
    expect(window.dstAmbiguous).toBe(false);

    const candidates = generateFor(window, {
      timeZone: zone,
      nowInstant: '2026-10-01T00:00:00Z',
      durationMinutes: 60,
      granularityMinutes: 60,
    });
    expect(candidates.map((candidate) => ns(candidate.startAt))).toEqual(
      [
        '2026-11-01T04:00:00Z',
        '2026-11-01T05:00:00Z',
        '2026-11-01T06:00:00Z',
        '2026-11-01T07:00:00Z',
      ].map(ns),
    );
    expect(startHours(candidates, zone)).toEqual([0, 1, 1, 2]);
    expect(candidates.map((candidate) => candidate.dstAmbiguous)).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it('a 01:30 candidate resolves to the earlier instant', () => {
    const window = mustWindow('2026-11-01', '01:30', '03:00', zone);
    const candidates = generateFor(window, {
      timeZone: zone,
      nowInstant: '2026-10-01T00:00:00Z',
      durationMinutes: 60,
      granularityMinutes: 60,
    });
    expectInstant(candidates[0].startAt, '2026-11-01T05:30:00Z');
    expect(candidates[0].dstAmbiguous).toBe(true);
  });
});

describe('sched-08 / sched-dst-03: rule across fall-back', () => {
  const zone = 'America/New_York';

  it('09:00-17:00 on 2026-11-01 ends 22:00Z (17:00 EST)', () => {
    const window = mustWindow('2026-11-01', '09:00', '17:00', zone);
    expectInstant(window.startInstant, '2026-11-01T14:00:00Z');
    expectInstant(window.endInstant, '2026-11-01T22:00:00Z');
    // 09:00-17:00 is 8 wall hours and no transition falls inside it
    // that day in this zone, so elapsed equals wall: 480 minutes.
    // (The blueprint prose calling this rule 9 wall hours is an
    // off-by-one; the end instant above is the normative part.)
    expect(elapsedMinutes(window.startInstant, window.endInstant)).toBe(480);
  });

  it('a rule spanning the transition preserves wall duration', () => {
    const fall = mustWindow('2026-11-01', '00:00', '09:00', zone);
    expectInstant(fall.startInstant, '2026-11-01T04:00:00Z');
    expectInstant(fall.endInstant, '2026-11-01T14:00:00Z');
    expect(elapsedMinutes(fall.startInstant, fall.endInstant)).toBe(600);

    const spring = mustWindow('2026-03-08', '00:00', '09:00', zone);
    expectInstant(spring.startInstant, '2026-03-08T05:00:00Z');
    expectInstant(spring.endInstant, '2026-03-08T13:00:00Z');
    expect(elapsedMinutes(spring.startInstant, spring.endInstant)).toBe(480);
  });
});

describe('sched-dst-05: appointment spanning a transition', () => {
  it('elapsed duration is kept across fall-back', () => {
    // 01:30 EDT (first occurrence) = 05:30Z; +60 elapsed = 06:30Z,
    // which displays locally as 01:30 EST (second occurrence).
    const occupied = buildOccupiedInterval({
      startAt: '2026-11-01T05:30:00Z',
      durationMinutes: 60,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
    });
    expectInstant(occupied.endAt, '2026-11-01T06:30:00Z');
    expect(
      instantToZonedParts(occupied.endAt, 'America/New_York'),
    ).toMatchObject({ date: '2026-11-01', hour: 1, minute: 30 });
    expectInstant(
      addElapsedMinutes('2026-11-01T05:30:00Z', 60),
      '2026-11-01T06:30:00Z',
    );
  });

  it('elapsed duration is kept across spring-forward', () => {
    const occupied = buildOccupiedInterval({
      startAt: '2026-03-08T06:30:00Z',
      durationMinutes: 60,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
    });
    expectInstant(occupied.endAt, '2026-03-08T07:30:00Z');
    expect(
      instantToZonedParts(occupied.endAt, 'America/New_York'),
    ).toMatchObject({ date: '2026-03-08', hour: 3, minute: 30 });
  });
});

describe('sched-dst-04: generated transition matrix 2024-2027', () => {
  const zones = [
    'America/New_York',
    'Europe/London',
    'Australia/Sydney',
    'Pacific/Auckland',
    'America/Santiago',
    'Asia/Kathmandu',
  ];

  function offsetMinutesAtNoon(date: string, timeZone: string): number {
    const offset = Temporal.PlainDateTime.from(
      `${date}T12:00:00`,
    ).toZonedDateTime(timeZone).offset;
    const match = /^([+-])(\d{2}):(\d{2})/.exec(offset);
    if (!match) {
      throw new Error(`unparseable offset ${offset}`);
    }
    const minutes = Number(match[2]) * 60 + Number(match[3]);
    return match[1] === '-' ? -minutes : minutes;
  }

  function addDays(date: string, days: number): string {
    return Temporal.PlainDate.from(date).add({ days }).toString();
  }

  it('every offset change materialises and generates sanely', () => {
    for (const timeZone of zones) {
      for (const year of [2024, 2025, 2026, 2027]) {
        let transitions = 0;
        const jan1 = `${year}-01-01`;
        const daysInYear = Temporal.PlainDate.from(jan1).daysInYear;
        for (let i = 0; i < daysInYear; i += 1) {
          const today = addDays(jan1, i);
          const tomorrow = addDays(today, 1);
          const before = offsetMinutesAtNoon(today, timeZone);
          const after = offsetMinutesAtNoon(tomorrow, timeZone);
          if (before === after) {
            continue;
          }
          transitions += 1;
          const springForward = after > before;

          const fullDay = materialiseWindow({
            date: tomorrow,
            startTime: '00:00',
            endTime: '23:59',
            timeZone,
          });
          expect(fullDay).not.toBeNull();
          if (!fullDay) {
            continue;
          }
          expect(ns(fullDay.endInstant)).toBeGreaterThan(
            ns(fullDay.startInstant),
          );

          let nullHours = 0;
          for (let hour = 0; hour < 23; hour += 1) {
            const probe = materialiseWindow({
              date: tomorrow,
              startTime: `${String(hour).padStart(2, '0')}:00`,
              endTime: `${String(hour + 1).padStart(2, '0')}:00`,
              timeZone,
            });
            if (!probe) {
              nullHours += 1;
            }
          }
          const lastHour = materialiseWindow({
            date: tomorrow,
            startTime: '23:00',
            endTime: '23:59',
            timeZone,
          });
          expect(lastHour).not.toBeNull();
          if (springForward) {
            expect(nullHours).toBeGreaterThanOrEqual(1);
          } else {
            expect(nullHours).toBe(0);
          }

          const candidates = generateFor(fullDay, {
            timeZone,
            nowInstant: '2023-01-01T00:00:00Z',
            maxAdvanceDays: 10000,
            durationMinutes: 60,
            granularityMinutes: 60,
          });
          expect(candidates.length).toBeGreaterThan(0);
          for (const [index, candidate] of candidates.entries()) {
            expect(ns(candidate.occupiedStartAt)).toBeGreaterThanOrEqual(
              ns(fullDay.startInstant),
            );
            expect(ns(candidate.occupiedEndAt)).toBeLessThanOrEqual(
              ns(fullDay.endInstant),
            );
            const parts = instantToZonedParts(candidate.startAt, timeZone);
            expect(
              resolveWallTime(parts.date, parts.time, timeZone).inGap,
            ).toBe(false);
            if (index > 0) {
              expect(
                elapsedMinutes(
                  candidates[index - 1].occupiedStartAt,
                  candidate.occupiedStartAt,
                ),
              ).toBe(60);
            }
          }
        }
        if (timeZone === 'Asia/Kathmandu') {
          expect(transitions).toBe(0);
        } else {
          expect(transitions).toBeGreaterThanOrEqual(1);
        }
      }
    }
  }, 30000);
});
