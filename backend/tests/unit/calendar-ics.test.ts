import { describe, expect, it } from 'vitest';
import { serializeCalendarFeed } from '../../src/modules/appointments/calendar-ics';

const BASE_URL = 'https://app.docforum.test';

type CalendarEvent = Parameters<typeof serializeCalendarFeed>[0][number];

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'appointment-1',
    status: 'scheduled',
    startTime: new Date('2026-01-15T09:00:00.000Z'),
    endTime: new Date('2026-01-15T09:30:00.000Z'),
    updatedAt: new Date('2026-01-10T08:15:30.000Z'),
    ...overrides,
  };
}

/** Split the serialized feed into physical lines (CRLF is the only line break). */
function physicalLines(ics: string): string[] {
  expect(ics.endsWith('\r\n')).toBe(true);
  return ics.slice(0, -2).split('\r\n');
}

/** Unfold RFC 5545 continuation lines (CRLF followed by a single space). */
function logicalLines(ics: string): string[] {
  const lines = physicalLines(ics);
  const logical: string[] = [];
  for (const line of lines) {
    if (line.startsWith(' ') && logical.length > 0) {
      logical[logical.length - 1] += line.slice(1);
    } else {
      logical.push(line);
    }
  }
  return logical;
}

describe('serializeCalendarFeed (issue #530)', () => {
  it('uses CRLF line endings and ends with one', () => {
    const ics = serializeCalendarFeed([makeEvent()], BASE_URL);

    expect(ics.endsWith('\r\n')).toBe(true);
    // Every LF must be preceded by CR, and no CR may stand alone.
    expect(/(^|[^\r])\n/.test(ics)).toBe(false);
    expect(/\r(?!\n)/.test(ics)).toBe(false);
  });

  it('serializes an empty feed as a valid VCALENDAR', () => {
    const ics = serializeCalendarFeed([], BASE_URL);
    const logical = logicalLines(ics);

    expect(logical[0]).toBe('BEGIN:VCALENDAR');
    expect(logical).toContain('VERSION:2.0');
    expect(logical).toContain('PRODID:-//DocForum//Doctor Schedule//EN');
    expect(logical).toContain('CALSCALE:GREGORIAN');
    expect(logical).toContain('METHOD:PUBLISH');
    expect(logical.at(-1)).toBe('END:VCALENDAR');
    expect(logical.filter((line) => line === 'BEGIN:VCALENDAR')).toHaveLength(1);
    expect(logical.some((line) => line.startsWith('BEGIN:VEVENT'))).toBe(false);
  });

  it('folds lines longer than 75 octets with a leading space', () => {
    const longId = 'a'.repeat(90);
    const ics = serializeCalendarFeed([makeEvent({ id: longId })], BASE_URL);
    const physical = physicalLines(ics);

    const foldedLines = physical.filter((line) => line.startsWith(' '));
    expect(foldedLines.length).toBeGreaterThan(0);
    for (const line of physical) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    }
    // The continuation starts with a single space and the logical line is whole.
    expect(foldedLines.every((line) => line.startsWith(' ') && !line.startsWith('  '))).toBe(true);
    expect(logicalLines(ics)).toContain(`UID:${longId}@docforum`);
  });

  it('never splits a multi-byte UTF-8 character across a fold', () => {
    // 2-byte, 3-byte and 4-byte characters, long enough to fold several times.
    const id = `é-中-🩺-${'é中🩺'.repeat(20)}`;
    const ics = serializeCalendarFeed([makeEvent({ id })], BASE_URL);
    const physical = physicalLines(ics);
    const decoder = new TextDecoder('utf-8', { fatal: true });

    for (const line of physical) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
      // A split multi-byte sequence would fail strict UTF-8 decoding here.
      expect(() => decoder.decode(Buffer.from(line, 'utf8'))).not.toThrow();
    }
    expect(logicalLines(ics)).toContain(`UID:${id}@docforum`);
  });

  it('escapes commas, semicolons, backslashes and newlines', () => {
    const id = 'a,b;c\\d\ne\rf\r\ng';
    const ics = serializeCalendarFeed([makeEvent({ id })], BASE_URL);

    expect(logicalLines(ics)).toContain('UID:a\\,b\\;c\\\\d\\ne\\nf\\ng@docforum');
  });

  it('emits STATUS:CANCELLED for cancelled and late_cancelled appointments', () => {
    for (const status of ['cancelled', 'late_cancelled'] as const) {
      const ics = serializeCalendarFeed([makeEvent({ status })], BASE_URL);
      expect(logicalLines(ics)).toContain('STATUS:CANCELLED');
    }

    const scheduled = serializeCalendarFeed([makeEvent({ status: 'scheduled' })], BASE_URL);
    expect(logicalLines(scheduled)).not.toContain('STATUS:CANCELLED');
  });

  it('formats UTC timestamps and the appointment URL', () => {
    const ics = serializeCalendarFeed([makeEvent()], BASE_URL);
    const logical = logicalLines(ics);

    expect(logical).toContain('DTSTAMP:20260110T081530Z');
    expect(logical).toContain('DTSTART:20260115T090000Z');
    expect(logical).toContain('DTEND:20260115T093000Z');
    expect(logical).toContain(`URL:${BASE_URL}/appointments/appointment-1`);
  });
});
