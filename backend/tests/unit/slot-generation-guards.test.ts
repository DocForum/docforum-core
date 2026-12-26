import { describe, expect, it } from 'vitest';
import { generateSlotsSchema, validateSlotGenerationDate } from '../../src/modules/availability/validation';
import { buildSlotRanges } from '../../src/modules/availability/slot-generation';

describe('slot generation input guard rails (issue #288)', () => {
  const validBase = {
    date: '2026-11-25',
    startHour: 9,
    endHour: 17,
    slotLengthMinutes: 30,
  };

  it('accepts valid slot generation inputs with divisible windows', () => {
    const parsed = generateSlotsSchema.parse(validBase);
    expect(parsed.slotLengthMinutes).toBe(30);
    expect(parsed.startHour).toBe(9);
    expect(parsed.endHour).toBe(17);
  });

  it('rejects slotLengthMinutes below the minimum (5 minutes)', () => {
    expect(() =>
      generateSlotsSchema.parse({
        ...validBase,
        slotLengthMinutes: 4,
      }),
    ).toThrow(/at least 5/);
  });

  it('rejects slotLengthMinutes above the maximum (240 minutes)', () => {
    expect(() =>
      generateSlotsSchema.parse({
        ...validBase,
        slotLengthMinutes: 241,
      }),
    ).toThrow(/cannot exceed 240/);
  });

  it('rejects slotLengthMinutes of 0 or negative', () => {
    expect(() =>
      generateSlotsSchema.parse({
        ...validBase,
        slotLengthMinutes: 0,
      }),
    ).toThrow();
  });

  it('rejects windows that are not cleanly divisible by slotLengthMinutes', () => {
    // 9 to 10 is 60 minutes; 45 does not divide 60
    expect(() =>
      generateSlotsSchema.parse({
        ...validBase,
        startHour: 9,
        endHour: 10,
        slotLengthMinutes: 45,
      }),
    ).toThrow('Window duration must be cleanly divisible by slotLengthMinutes.');
  });

  it('rejects startHour >= endHour', () => {
    expect(() =>
      generateSlotsSchema.parse({
        ...validBase,
        startHour: 17,
        endHour: 9,
      }),
    ).toThrow('startHour must be before endHour.');

    expect(() =>
      generateSlotsSchema.parse({
        ...validBase,
        startHour: 10,
        endHour: 10,
      }),
    ).toThrow('startHour must be before endHour.');
  });

  it('rejects invalid date format in schema', () => {
    expect(() =>
      generateSlotsSchema.parse({
        ...validBase,
        date: '25-11-2026',
      }),
    ).toThrow('date must be YYYY-MM-DD');
  });

  it('rejects dates in the past in the doctor time zone with coded 400', () => {
    const fixedNow = new Date('2026-11-20T12:00:00.000Z');
    // For Africa/Lagos (UTC+1), 2026-11-19 is in the past
    expect(() => validateSlotGenerationDate('2026-11-19', 'Africa/Lagos', fixedNow)).toThrowError(
      expect.objectContaining({
        status: 400,
        code: 'SLOT_DATE_IN_PAST',
        message: 'Cannot generate slots for a date in the past.',
      }),
    );
  });

  it('rejects dates beyond the configurable horizon with coded 400', () => {
    const fixedNow = new Date('2026-11-20T12:00:00.000Z');
    // 2 years in the future is beyond default 365-day horizon
    expect(() => validateSlotGenerationDate('2028-11-25', 'Africa/Lagos', fixedNow)).toThrowError(
      expect.objectContaining({
        status: 400,
        code: 'SLOT_DATE_BEYOND_HORIZON',
      }),
    );
  });

  it('rejects invalid calendar dates like 2026-02-30', () => {
    const fixedNow = new Date('2026-01-01T12:00:00.000Z');
    expect(() => validateSlotGenerationDate('2026-02-30', 'UTC', fixedNow)).toThrowError(
      expect.objectContaining({
        status: 400,
        code: 'INVALID_DATE',
      }),
    );
  });

  it('rejects invalid IANA time zone strings', () => {
    expect(() => validateSlotGenerationDate('2026-11-25', 'Invalid/Timezone')).toThrowError(
      expect.objectContaining({
        status: 400,
        code: 'INVALID_TIME_ZONE',
      }),
    );
  });

  it('skips slots that are already in the past when generating for today', () => {
    // Simulated time: 10:30 UTC on 2026-11-20
    const now = new Date('2026-11-20T10:30:00.000Z');
    const slots = buildSlotRanges({
      doctorProfileId: 'doc-test',
      date: '2026-11-20',
      startHour: 9,
      endHour: 13,
      slotLengthMinutes: 30,
      timeZone: 'UTC',
      skipBefore: now,
    });

    // 09:00, 09:30, 10:00 start times are <= 10:30, so they must be skipped.
    // 10:30 slot starts exactly at now, so start <= skipBefore skips it.
    // Slots remaining must be 11:00-11:30, 11:30-12:00, 12:00-12:30, 12:30-13:00 (4 slots)
    expect(slots.length).toBe(4);
    expect(slots[0].startTime.toISOString()).toBe('2026-11-20T11:00:00.000Z');
    expect(slots[slots.length - 1].endTime.toISOString()).toBe('2026-11-20T13:00:00.000Z');
  });

  it('omits trailing remainder when window duration is not cleanly divisible in buildSlotRanges', () => {
    // 9 to 11 is 120 minutes. With slotLengthMinutes: 50:
    // Slot 1: 09:00 - 09:50
    // Slot 2: 09:50 - 10:40
    // Remainder 10:40 - 11:00 is only 20 mins, so it is omitted.
    const slots = buildSlotRanges({
      doctorProfileId: 'doc-test',
      date: '2026-11-25',
      startHour: 9,
      endHour: 11,
      slotLengthMinutes: 50,
      timeZone: 'UTC',
    });
    expect(slots.length).toBe(2);
    expect(slots[0].startTime.toISOString()).toBe('2026-11-25T09:00:00.000Z');
    expect(slots[0].endTime.toISOString()).toBe('2026-11-25T09:50:00.000Z');
    expect(slots[1].startTime.toISOString()).toBe('2026-11-25T09:50:00.000Z');
    expect(slots[1].endTime.toISOString()).toBe('2026-11-25T10:40:00.000Z');
  });

  it('rejects invalid slotLengthMinutes directly in buildSlotRanges', () => {
    expect(() =>
      buildSlotRanges({
        doctorProfileId: 'doc-test',
        date: '2026-11-25',
        startHour: 9,
        endHour: 17,
        slotLengthMinutes: 0,
        timeZone: 'UTC',
      }),
    ).toThrow('slotLengthMinutes must be a positive integer.');

    expect(() =>
      buildSlotRanges({
        doctorProfileId: 'doc-test',
        date: '2026-11-25',
        startHour: 9,
        endHour: 17,
        slotLengthMinutes: -10,
        timeZone: 'UTC',
      }),
    ).toThrow('slotLengthMinutes must be a positive integer.');
  });

  it('rejects invalid startHour and endHour directly in buildSlotRanges', () => {
    expect(() =>
      buildSlotRanges({
        doctorProfileId: 'doc-test',
        date: '2026-11-25',
        startHour: 18,
        endHour: 9,
        slotLengthMinutes: 30,
        timeZone: 'UTC',
      }),
    ).toThrow('startHour must be before endHour, both within 0-24.');

    expect(() =>
      buildSlotRanges({
        doctorProfileId: 'doc-test',
        date: '2026-11-25',
        startHour: -1,
        endHour: 10,
        slotLengthMinutes: 30,
        timeZone: 'UTC',
      }),
    ).toThrow('startHour must be before endHour, both within 0-24.');

    expect(() =>
      buildSlotRanges({
        doctorProfileId: 'doc-test',
        date: '2026-11-25',
        startHour: 9,
        endHour: 25,
        slotLengthMinutes: 30,
        timeZone: 'UTC',
      }),
    ).toThrow('startHour must be before endHour, both within 0-24.');
  });

  it('rejects invalid date format directly in buildSlotRanges', () => {
    expect(() =>
      buildSlotRanges({
        doctorProfileId: 'doc-test',
        date: 'invalid-date',
        startHour: 9,
        endHour: 17,
        slotLengthMinutes: 30,
        timeZone: 'UTC',
      }),
    ).toThrow('date must be a valid ISO date.');

    expect(() =>
      buildSlotRanges({
        doctorProfileId: 'doc-test',
        date: '2026-11-25',
        startHour: 9,
        endHour: 17,
        slotLengthMinutes: 30,
        timeZone: 'Invalid/Zone',
      }),
    ).toThrow('date and timeZone must produce a valid slot range.');
  });

  it('skips overlapping slots with varied existing slot formats in buildSlotRanges', () => {
    const baseInput = {
      doctorProfileId: 'doc-test',
      date: '2026-11-25',
      startHour: 9,
      endHour: 12,
      slotLengthMinutes: 60,
      timeZone: 'UTC',
    };
    // 9-10, 10-11, 11-12 (3 slots)
    // Overlap 10-11 using object with Date
    const start10 = new Date('2026-11-25T10:00:00.000Z');
    const end11 = new Date('2026-11-25T11:00:00.000Z');
    const slots = buildSlotRanges(baseInput, [{ startTime: start10, endTime: end11 }]);
    expect(slots.length).toBe(2);
    expect(slots[0].startTime.toISOString()).toBe('2026-11-25T09:00:00.000Z');
    expect(slots[1].startTime.toISOString()).toBe('2026-11-25T11:00:00.000Z');

    // Overlap 9-10 using raw timestamp number
    const start9 = new Date('2026-11-25T09:00:00.000Z').getTime();
    const slotsNum = buildSlotRanges(baseInput, [start9]);
    expect(slotsNum.length).toBe(2);
    expect(slotsNum[0].startTime.toISOString()).toBe('2026-11-25T10:00:00.000Z');
  });
});

describe('HH:MM slot-generation windows (issue #492)', () => {
  const base = { date: '2027-01-12', slotLengthMinutes: 30 };
  const build = (window: Record<string, unknown>, timeZone = 'UTC', slotLengthMinutes = 30) =>
    buildSlotRanges({ doctorProfileId: 'doc-test', date: base.date, slotLengthMinutes, timeZone, ...window });
  const iso = (slots: ReturnType<typeof buildSlotRanges>) =>
    slots.map((slot) => [slot.startTime.toISOString(), slot.endTime.toISOString()]);

  describe('generateSlotsSchema', () => {
    it('accepts startTime/endTime on a 5-minute grid', () => {
      const parsed = generateSlotsSchema.parse({ ...base, startTime: '08:30', endTime: '12:30' });
      expect(parsed.startTime).toBe('08:30');
      expect(parsed.endTime).toBe('12:30');
      expect(parsed.startHour).toBeUndefined();
      expect(() => generateSlotsSchema.parse({ ...base, startTime: '13:15', endTime: '17:15', slotLengthMinutes: 15 }))
        .not.toThrow();
    });

    it('still accepts the whole-hour fields on their own', () => {
      const parsed = generateSlotsSchema.parse({ ...base, startHour: 9, endHour: 17 });
      expect(parsed).toMatchObject({ startHour: 9, endHour: 17 });
    });

    it('rejects a body that sends both forms, including a mixed pair', () => {
      expect(() => generateSlotsSchema.parse({ ...base, startHour: 8, endHour: 12, startTime: '08:30', endTime: '12:30' }))
        .toThrow('Send either startHour/endHour or startTime/endTime, not both.');
      expect(() => generateSlotsSchema.parse({ ...base, startHour: 8, endTime: '12:30' }))
        .toThrow('Send either startHour/endHour or startTime/endTime, not both.');
    });

    it('rejects half a pair or no window at all', () => {
      expect(() => generateSlotsSchema.parse({ ...base, startTime: '08:30' })).toThrow('startTime and endTime must be sent together.');
      expect(() => generateSlotsSchema.parse({ ...base, endTime: '12:30' })).toThrow('startTime and endTime must be sent together.');
      expect(() => generateSlotsSchema.parse({ ...base, startHour: 9 })).toThrow('Send startHour and endHour, or startTime and endTime.');
      expect(() => generateSlotsSchema.parse(base)).toThrow('Send startHour and endHour, or startTime and endTime.');
    });

    it('rejects minutes that are not a multiple of 5 and malformed times', () => {
      expect(() => generateSlotsSchema.parse({ ...base, startTime: '08:32', endTime: '12:30' })).toThrow(/multiple of 5/);
      expect(() => generateSlotsSchema.parse({ ...base, startTime: '08:30', endTime: '12:31' })).toThrow(/multiple of 5/);
      for (const bad of ['8:30', '24:00', '23:60', '0830', '']) {
        expect(() => generateSlotsSchema.parse({ ...base, startTime: bad, endTime: '24:00' })).toThrow();
      }
      for (const bad of ['24:05', '25:00', '12:3']) {
        expect(() => generateSlotsSchema.parse({ ...base, startTime: '08:00', endTime: bad })).toThrow();
      }
    });

    it('allows 24:00 as the end of day but not 00:00', () => {
      expect(generateSlotsSchema.parse({ ...base, startTime: '22:00', endTime: '24:00' }).endTime).toBe('24:00');
      expect(() => generateSlotsSchema.parse({ ...base, startTime: '00:00', endTime: '00:00' }))
        .toThrow('endTime cannot be 00:00; use 24:00 for end of day.');
    });

    it('keeps the start-before-end and divisibility rules in minutes', () => {
      expect(() => generateSlotsSchema.parse({ ...base, startTime: '12:30', endTime: '08:30' })).toThrow('startTime must be before endTime.');
      expect(() => generateSlotsSchema.parse({ ...base, startTime: '08:30', endTime: '08:30' })).toThrow('startTime must be before endTime.');
      // 08:30-09:15 is 45 minutes; 30 does not divide it.
      expect(() => generateSlotsSchema.parse({ ...base, startTime: '08:30', endTime: '09:15' }))
        .toThrow('Window duration must be cleanly divisible by slotLengthMinutes.');
      expect(() => generateSlotsSchema.parse({ ...base, startTime: '08:30', endTime: '09:15', slotLengthMinutes: 15 })).not.toThrow();
    });
  });

  describe('buildSlotRanges', () => {
    it('builds an 08:30-12:30 window in UTC and in a fixed-offset zone', () => {
      const utc = build({ startTime: '08:30', endTime: '12:30' });
      expect(utc).toHaveLength(8);
      expect(utc[0].startTime.toISOString()).toBe('2027-01-12T08:30:00.000Z');
      expect(utc[7].endTime.toISOString()).toBe('2027-01-12T12:30:00.000Z');

      const lagos = build({ startTime: '08:30', endTime: '12:30' }, 'Africa/Lagos');
      expect(lagos[0].startTime.toISOString()).toBe('2027-01-12T07:30:00.000Z');
      expect(lagos[7].endTime.toISOString()).toBe('2027-01-12T11:30:00.000Z');

      // A zone with a half-hour offset: India is UTC+5:30.
      const kolkata = build({ startTime: '13:15', endTime: '14:15' }, 'Asia/Kolkata', 15);
      expect(iso(kolkata)[0]).toEqual(['2027-01-12T07:45:00.000Z', '2027-01-12T08:00:00.000Z']);
      expect(kolkata).toHaveLength(4);
    });

    it('produces exactly the same slots for the old hour shape and the equivalent HH:MM shape', () => {
      for (const timeZone of ['UTC', 'Africa/Lagos', 'America/New_York', 'Europe/London']) {
        expect(build({ startTime: '09:00', endTime: '17:00' }, timeZone)).toEqual(build({ startHour: 9, endHour: 17 }, timeZone));
        expect(build({ startTime: '00:00', endTime: '24:00' }, timeZone, 60)).toEqual(build({ startHour: 0, endHour: 24 }, timeZone, 60));
      }
    });

    it('treats 24:00 as midnight at the end of the day', () => {
      const slots = build({ startTime: '23:00', endTime: '24:00' });
      expect(iso(slots)).toEqual([
        ['2027-01-12T23:00:00.000Z', '2027-01-12T23:30:00.000Z'],
        ['2027-01-12T23:30:00.000Z', '2027-01-13T00:00:00.000Z'],
      ]);
    });

    it('shortens a window that spans the spring-forward gap (America/New_York, 2027-03-14)', () => {
      // Clocks jump 02:00 EST -> 03:00 EDT, so local 01:30-03:30 is one real hour.
      const slots = buildSlotRanges({
        doctorProfileId: 'doc-test', date: '2027-03-14', startTime: '01:30', endTime: '03:30', slotLengthMinutes: 30, timeZone: 'America/New_York',
      });
      expect(iso(slots)).toEqual([
        ['2027-03-14T06:30:00.000Z', '2027-03-14T07:00:00.000Z'],
        ['2027-03-14T07:00:00.000Z', '2027-03-14T07:30:00.000Z'],
      ]);
    });

    it.each([
      // London jumps 01:00 GMT -> 02:00 BST at 01:00Z.
      ['ends when the clock jumps', 'Europe/London', '2027-03-28', '00:00', '01:00', ['2027-03-28T00:00:00.000Z', '2027-03-28T00:30:00.000Z']],
      ['ends inside the skipped hour', 'Europe/London', '2027-03-28', '00:00', '01:30', ['2027-03-28T00:00:00.000Z', '2027-03-28T00:30:00.000Z']],
      ['starts at the skipped hour', 'Europe/London', '2027-03-28', '01:00', '03:00', ['2027-03-28T01:00:00.000Z', '2027-03-28T01:30:00.000Z']],
      ['starts inside the skipped hour', 'Europe/London', '2027-03-28', '01:30', '02:30', ['2027-03-28T01:00:00.000Z']],
      ['is the skipped hour', 'Europe/London', '2027-03-28', '01:00', '02:00', []],
      ['lies inside the skipped hour', 'Europe/London', '2027-03-28', '01:15', '01:45', []],
      // New York jumps 02:00 EST -> 03:00 EDT at 07:00Z.
      ['ends when the clock jumps', 'America/New_York', '2027-03-14', '01:00', '02:00', ['2027-03-14T06:00:00.000Z', '2027-03-14T06:30:00.000Z']],
      // Cairo skips midnight itself, so `24:00` the day before is a skipped time.
      ['ends at a skipped midnight', 'Africa/Cairo', '2027-04-29', '23:00', '24:00', ['2027-04-29T21:00:00.000Z', '2027-04-29T21:30:00.000Z']],
      // Lord Howe Island only moves by 30 minutes.
      ['starts in a half-hour jump', 'Australia/Lord_Howe', '2027-10-03', '02:00', '03:00', ['2027-10-02T15:30:00.000Z']],
    ])('handles a window that %s (%s, %s %s-%s)', (_name, timeZone, date, startTime, endTime, expected) => {
      const slots = buildSlotRanges({ doctorProfileId: 'doc-test', date, startTime, endTime, slotLengthMinutes: 30, timeZone });
      expect(slots.map((slot) => slot.startTime.toISOString())).toEqual(expected);
    });

    it('lengthens a window that spans the fall-back hour (Europe/London, 2027-10-31)', () => {
      // Clocks go back 02:00 BST -> 01:00 GMT, so local 00:30-02:30 is three real hours.
      const slots = buildSlotRanges({
        doctorProfileId: 'doc-test', date: '2027-10-31', startTime: '00:30', endTime: '02:30', slotLengthMinutes: 30, timeZone: 'Europe/London',
      });
      expect(slots).toHaveLength(6);
      expect(slots[0].startTime.toISOString()).toBe('2027-10-30T23:30:00.000Z');
      expect(slots[5].endTime.toISOString()).toBe('2027-10-31T02:30:00.000Z');
    });

    it('skips HH:MM slots that already started when generating for today', () => {
      const slots = buildSlotRanges({
        doctorProfileId: 'doc-test', date: '2026-11-20', startTime: '09:30', endTime: '11:30', slotLengthMinutes: 30, timeZone: 'UTC',
        skipBefore: new Date('2026-11-20T10:15:00.000Z'),
      });
      expect(slots.map((slot) => slot.startTime.toISOString())).toEqual(['2026-11-20T10:30:00.000Z', '2026-11-20T11:00:00.000Z']);
    });

    it('rejects mixed, partial or inverted HH:MM windows directly', () => {
      expect(() => build({ startHour: 8, endTime: '12:30' })).toThrow('Send either startHour/endHour or startTime/endTime, not both.');
      expect(() => build({ startTime: '08:30' })).toThrow('startTime must be before endTime, both within 00:00-24:00.');
      expect(() => build({ startTime: '12:30', endTime: '08:30' })).toThrow('startTime must be before endTime, both within 00:00-24:00.');
      expect(() => build({ startTime: '24:00', endTime: '24:00' })).toThrow('startTime must be before endTime, both within 00:00-24:00.');
      expect(() => build({ startTime: '08:30', endTime: '25:00' })).toThrow('startTime must be before endTime, both within 00:00-24:00.');
    });
  });
});
