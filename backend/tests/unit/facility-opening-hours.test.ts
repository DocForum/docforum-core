// Facility opening hours (issue #520): pure weekly-schedule validation and
// the local-time open/closed evaluation, including overnight ranges and DST
// boundary days. Database/API behaviour is in tests/integration/facility-hours.test.mts.
import { describe, expect, it } from 'vitest';
import {
  isOpenAt,
  openingHoursSchema,
  parseOpeningHours,
  type OpeningHours,
} from '../../src/modules/facilities/opening-hours';

function hours(partial: Record<string, { open: string; close: string }[]>): OpeningHours {
  return openingHoursSchema.parse(partial);
}

describe('openingHoursSchema', () => {
  it('normalizes omitted days to empty arrays and accepts HH:MM-HH:MM strings', () => {
    const parsed = hours({ monday: [{ open: '09:00', close: '17:00' }], tuesday: [{ open: '10:00', close: '12:00' }] });
    expect(parsed.monday).toEqual([{ open: '09:00', close: '17:00' }]);
    expect(parsed.wednesday).toEqual([]);
    expect(parsed.sunday).toEqual([]);

    expect(parseOpeningHours({ friday: ['22:00-02:00'] })?.friday).toEqual([{ open: '22:00', close: '02:00' }]);
    expect(parseOpeningHours(null)).toBeNull();
  });

  it('rejects malformed times, equal open/close, unknown days and unknown keys', () => {
    expect(openingHoursSchema.safeParse({ monday: [{ open: '9:00', close: '17:00' }] }).success).toBe(false);
    expect(openingHoursSchema.safeParse({ monday: [{ open: '09:00', close: '09:00' }] }).success).toBe(false);
    expect(openingHoursSchema.safeParse({ monday: ['09:00-09:00'] }).success).toBe(false);
    expect(openingHoursSchema.safeParse({ funday: [] }).success).toBe(false);
    expect(openingHoursSchema.safeParse({ monday: [{ open: '09:00', close: '17:00', note: 'x' }] }).success).toBe(false);
  });
});

describe('isOpenAt', () => {
  it('returns null (hours unknown) when hours or a valid time zone are absent', () => {
    const at = new Date('2026-12-21T12:00:00Z');
    expect(isOpenAt(null, 'UTC', at)).toBeNull();
    expect(isOpenAt(hours({ monday: [{ open: '09:00', close: '17:00' }] }), null, at)).toBeNull();
    expect(isOpenAt(hours({ monday: [{ open: '09:00', close: '17:00' }] }), 'Not/AZone', at)).toBeNull();
  });

  it('evaluates ranges on the local weekday and treats close as exclusive', () => {
    const schedule = hours({
      monday: [{ open: '09:00', close: '17:00' }],
      tuesday: [{ open: '09:00', close: '12:00' }, { open: '13:00', close: '17:00' }],
    });
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-21T08:59:00Z'))).toBe(false);
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-21T09:00:00Z'))).toBe(true);
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-21T16:59:00Z'))).toBe(true);
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-21T17:00:00Z'))).toBe(false);
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-22T12:30:00Z'))).toBe(false);
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-22T13:00:00Z'))).toBe(true);
  });

  it('uses the facility time zone, not UTC', () => {
    const schedule = hours({ monday: [{ open: '09:00', close: '17:00' }] });
    // 09:30 in Lagos (UTC+1) is 08:30 UTC.
    expect(isOpenAt(schedule, 'Africa/Lagos', new Date('2026-12-21T08:30:00Z'))).toBe(true);
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-21T08:30:00Z'))).toBe(false);
  });

  it('handles overnight ranges on both the opening day and the following morning', () => {
    const schedule = hours({
      friday: [{ open: '22:00', close: '02:00' }],
      sunday: [{ open: '22:00', close: '00:00' }],
    });
    // Friday 21:59 -> closed; Friday 23:00 -> open.
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-18T21:59:00Z'))).toBe(false);
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-18T23:00:00Z'))).toBe(true);
    // Saturday after midnight is still Friday's range until 02:00 exclusive.
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-19T01:59:00Z'))).toBe(true);
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-19T02:00:00Z'))).toBe(false);
    // Sunday's 22:00-00:00 range ends at midnight, not a minute into Monday.
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-20T23:59:00Z'))).toBe(true);
    expect(isOpenAt(schedule, 'UTC', new Date('2026-12-21T00:00:00Z'))).toBe(false);
  });

  it('follows local wall-clock across DST transitions', () => {
    // America/New_York: on 2026-03-08 clocks jump 02:00 -> 03:00.
    const springSchedule = hours({ sunday: [{ open: '01:00', close: '04:00' }] });
    expect(isOpenAt(springSchedule, 'America/New_York', new Date('2026-03-08T06:30:00Z'))).toBe(true); // 01:30 EST
    expect(isOpenAt(springSchedule, 'America/New_York', new Date('2026-03-08T07:30:00Z'))).toBe(true); // 03:30 EDT
    expect(isOpenAt(springSchedule, 'America/New_York', new Date('2026-03-08T08:00:00Z'))).toBe(false); // 04:00 EDT

    // A range wholly inside the skipped 02:00-03:00 hour never matches, since
    // no instant has that local wall-clock time.
    const skippedHour = hours({ sunday: [{ open: '02:30', close: '02:45' }] });
    expect(isOpenAt(skippedHour, 'America/New_York', new Date('2026-03-08T06:59:00Z'))).toBe(false); // 01:59 EST
    expect(isOpenAt(skippedHour, 'America/New_York', new Date('2026-03-08T07:00:00Z'))).toBe(false); // 03:00 EDT

    // On 2026-11-01 clocks fall back 02:00 -> 01:00, so 01:30 happens twice
    // (EDT at 05:30Z and EST at 06:30Z); both occurrences are open.
    const fallSchedule = hours({ sunday: [{ open: '01:15', close: '01:45' }] });
    expect(isOpenAt(fallSchedule, 'America/New_York', new Date('2026-11-01T05:30:00Z'))).toBe(true); // 01:30 EDT
    expect(isOpenAt(fallSchedule, 'America/New_York', new Date('2026-11-01T06:30:00Z'))).toBe(true); // 01:30 EST
    expect(isOpenAt(fallSchedule, 'America/New_York', new Date('2026-11-01T06:45:00Z'))).toBe(false); // 01:45 EST
  });
});
