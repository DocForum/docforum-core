import { z } from 'zod';
import { formatInTimeZone } from 'date-fns-tz';
import { config } from '../../config';
import { HttpError } from '../../http-error';
import { isValidIanaTimeZone } from '../../utils/time-zones';

export function assertValidTimeZone(timeZone: string): void {
  if (!isValidIanaTimeZone(timeZone)) {
    throw new HttpError('INVALID_TIME_ZONE', `Invalid time zone: ${timeZone}`);
  }
}

export const generateSlotsSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
    startHour: z.number().int().min(0, 'startHour must be at least 0').max(23, 'startHour must be at most 23').optional(),
    endHour: z.number().int().min(1, 'endHour must be at least 1').max(24, 'endHour must be at most 24').optional(),
    startTime:
      z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'startTime must be HH:MM, minutes multiple of 5').optional(),
    endTime:
      z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$|^24:00$/, 'endTime must be HH:MM, minutes multiple of 5, 24:00 allowed as end of day').optional(),
    slotLengthMinutes: z
      .number()
      .int()
      .min(
        config.availability.slotMinDurationMinutes,
        `slotLengthMinutes must be at least ${config.availability.slotMinDurationMinutes}`,
      )
      .max(
        config.availability.slotMaxDurationMinutes,
        `slotLengthMinutes cannot exceed ${config.availability.slotMaxDurationMinutes}`,
      ),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasStartHour = data.startHour !== undefined;
    const hasStartTime = data.startTime !== undefined;
    const hasEndHour = data.endHour !== undefined;
    const hasEndTime = data.endTime !== undefined;

    // Reject if both start forms or both end forms are provided
    if (hasStartHour === hasStartTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide either startHour or startTime, not both or neither.',
        path: ['startHour', 'startTime'],
      });
      return;
    }
    if (hasEndHour === hasEndTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide either endHour or endTime, not both or neither.',
        path: ['endHour', 'endTime'],
      });
      return;
    }

    // When using hour fields, validate as before
    if (hasStartHour && hasEndHour) {
      const startHour = data.startHour!;
      const endHour = data.endHour!;
      if (startHour >= endHour) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'startHour must be before endHour.',
          path: ['startHour'],
        });
        return;
      }
      const windowMinutes = (endHour - startHour) * 60;
      if (windowMinutes % data.slotLengthMinutes !== 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Window duration must be cleanly divisible by slotLengthMinutes.',
          path: ['slotLengthMinutes'],
        });
      }
      return;
    }

    // When using time fields, validate window in minutes
    if (hasStartTime && hasEndTime) {
      // Reject endTime of "00:00"
      if (data.endTime === '00:00') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'endTime must not be 00:00.',
          path: ['endTime'],
        });
        return;
      }
      const startMin = parseInt(data.startTime!.slice(0, 2)) * 60 + parseInt(data.startTime!.slice(3, 5));
      const endMin = parseInt(data.endTime!.slice(0, 2)) * 60 + parseInt(data.endTime!.slice(3, 5));
      const windowMinutes = endMin - startMin;
      if (windowMinutes <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'endTime must be after startTime.',
          path: ['endTime'],
        });
        return;
      }
      if (windowMinutes % data.slotLengthMinutes !== 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Window duration must be cleanly divisible by slotLengthMinutes.',
          path: ['slotLengthMinutes'],
        });
      }
      return;
    }

    // Mixed forms (one hour, one time) are rejected by the above checks
    // if exactly one start and one end form are present but mixed, they fall through
    // to the default Zod strict mode which will catch missing required fields.
  });

// --- Batch slot generation (issue #493) ------------------------------------

/** Body for `POST /availability/doctors/:doctorProfileId/slots/generate-batch`:
 * the single-day generation fields applied to an explicit list of dates
 * (not a recurrence engine — PRD §8.3.6). */
export const generateSlotsBatchSchema = z
  .object({
    dates: z
      .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'each date must be YYYY-MM-DD'))
      .min(1, 'at least one date is required')
      .max(31, 'at most 31 dates per batch')
      .superRefine((dates, ctx) => {
        const seen = new Set<string>();
        for (const date of dates) {
          if (seen.has(date)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate date: ${date}.` });
          }
          seen.add(date);
        }
      }),
    startHour: z.number().int().min(0, 'startHour must be at least 0').max(23, 'startHour must be at most 23'),
    endHour: z.number().int().min(1, 'endHour must be at least 1').max(24, 'endHour must be at most 24'),
    slotLengthMinutes: z
      .number()
      .int()
      .min(
        config.availability.slotMinDurationMinutes,
        `slotLengthMinutes must be at least ${config.availability.slotMinDurationMinutes}`,
      )
      .max(
        config.availability.slotMaxDurationMinutes,
        `slotLengthMinutes cannot exceed ${config.availability.slotMaxDurationMinutes}`,
      ),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.startHour >= data.endHour) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'startHour must be before endHour.',
        path: ['startHour'],
      });
      return;
    }
    const windowMinutes = (data.endHour - data.startHour) * 60;
    if (windowMinutes % data.slotLengthMinutes !== 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Window duration must be cleanly divisible by slotLengthMinutes.',
        path: ['slotLengthMinutes'],
      });
    }
  });

export function validateSlotGenerationDate(date: string, timeZone: string, now = new Date()): void {
  assertValidTimeZone(timeZone);

  const dateObj = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(dateObj.getTime()) || dateObj.toISOString().slice(0, 10) !== date) {
    throw new HttpError('INVALID_DATE', 'date must be a valid ISO date (YYYY-MM-DD).');
  }

  const todayInZone = formatInTimeZone(now, timeZone, 'yyyy-MM-dd');
  if (date < todayInZone) {
    throw new HttpError('SLOT_DATE_IN_PAST', 'Cannot generate slots for a date in the past.');
  }

  const [y, m, d] = todayInZone.split('-').map(Number);
  const maxDate = new Date(Date.UTC(y, m - 1, d + config.availability.slotMaxHorizonDays));
  const maxDateStr = maxDate.toISOString().slice(0, 10);
  if (date > maxDateStr) {
    throw new HttpError(
      'SLOT_DATE_BEYOND_HORIZON',
      `Date cannot be beyond ${config.availability.slotMaxHorizonDays} days in the future.`);
  }
}

export const listSlotsQuerySchema = z
  .object({
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

// --- Closure calendar (Phase 2, issue #131) --------------------------------

/** A real calendar day, `YYYY-MM-DD` (rejects 2026-02-30). */
const calendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    // `toISOString` throws on an invalid date, so check before comparing.
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, 'date must be a real calendar day');

/**
 * Body for `POST /availability/admin/closures`. The range is inclusive; the
 * zone is the zone the all-day range is read in (defaults to UTC in the
 * service). Scope/facility consistency and the range size are checked in the
 * service, where the DB-backed facility lookup and the configured horizon are
 * available.
 */
export const createClosurePeriodSchema = z
  .object({
    scope: z.enum(['platform', 'facility']),
    facilityProfileId: z.string().min(1).optional(),
    startDate: calendarDateSchema,
    endDate: calendarDateSchema,
    timeZone: z.string().min(1).max(64).optional(),
    reason: z.string().trim().min(1, 'reason is required').max(200),
  })
  .strict();

/** Body for `PATCH /availability/admin/closures/:closureId` — partial, at
 * least one field. The version comes from `If-Match`, not the body. */
export const updateClosurePeriodSchema = z
  .object({
    startDate: calendarDateSchema.optional(),
    endDate: calendarDateSchema.optional(),
    timeZone: z.string().min(1).max(64).optional(),
    reason: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: 'At least one of startDate, endDate, timeZone or reason is required.',
  });

/** Query for both closure lists. `from`/`to` bound the calendar range
 * (inclusive); the public list defaults `from` to today, the admin list does
 * not filter at all unless asked. */
export const listClosurePeriodsQuerySchema = z
  .object({
    from: calendarDateSchema.optional(),
    to: calendarDateSchema.optional(),
    scope: z.enum(['platform', 'facility']).optional(),
  })
  .strict();
