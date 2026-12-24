import { z } from 'zod';
import { timeZoneSchema } from '../../utils/time-zones';

export const setVerificationStatusSchema = z.object({
  status: z.enum(['pending', 'verified', 'rejected']),
});

// Issue #496: BCP 47 primary language subtags. The platform's own interface
// only ships en/fr, but a doctor's consultation language is broader than the
// UI language — validated against the ISO 639-1 two-letter set rather than a
// narrow allowlist of the UI's own languages.
const ISO_639_1 = new Set([
  'aa', 'ab', 'ae', 'af', 'ak', 'am', 'an', 'ar', 'as', 'av', 'ay', 'az', 'ba', 'be', 'bg', 'bh', 'bi', 'bm', 'bn',
  'bo', 'br', 'bs', 'ca', 'ce', 'ch', 'co', 'cr', 'cs', 'cu', 'cv', 'cy', 'da', 'de', 'dv', 'dz', 'ee', 'el', 'en',
  'eo', 'es', 'et', 'eu', 'fa', 'ff', 'fi', 'fj', 'fo', 'fr', 'fy', 'ga', 'gd', 'gl', 'gn', 'gu', 'gv', 'ha', 'he',
  'hi', 'ho', 'hr', 'ht', 'hu', 'hy', 'hz', 'ia', 'id', 'ie', 'ig', 'ii', 'ik', 'io', 'is', 'it', 'iu', 'ja', 'jv',
  'ka', 'kg', 'ki', 'kj', 'kk', 'kl', 'km', 'kn', 'ko', 'kr', 'ks', 'ku', 'kv', 'kw', 'ky', 'la', 'lb', 'lg', 'li',
  'ln', 'lo', 'lt', 'lu', 'lv', 'mg', 'mh', 'mi', 'mk', 'ml', 'mn', 'mr', 'ms', 'mt', 'my', 'na', 'nb', 'nd', 'ne',
  'ng', 'nl', 'nn', 'no', 'nr', 'nv', 'ny', 'oc', 'oj', 'om', 'or', 'os', 'pa', 'pi', 'pl', 'ps', 'pt', 'qu', 'rm',
  'rn', 'ro', 'ru', 'rw', 'sa', 'sc', 'sd', 'se', 'sg', 'si', 'sk', 'sl', 'sm', 'sn', 'so', 'sq', 'sr', 'ss', 'st',
  'su', 'sv', 'sw', 'ta', 'te', 'tg', 'th', 'ti', 'tk', 'tl', 'tn', 'to', 'tr', 'ts', 'tt', 'tw', 'ty', 'ug', 'uk',
  'ur', 'uz', 've', 'vi', 'vo', 'wa', 'wo', 'xh', 'yi', 'yo', 'za', 'zh', 'zu',
]);

export const languageTagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((tag) => ISO_639_1.has(tag), 'Must be a known ISO 639-1 language subtag, e.g. "en", "fr", "yo".');

export const setMySpecialtiesSchema = z.object({
  specialtyIds: z.array(z.string().uuid()).max(30).transform((ids) => [...new Set(ids)]),
}).strict();

export const publicDoctorListQuerySchema = z.object({
  specialty: z.string().trim().min(1).max(100).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  // Issue #60: a curated symptom slug resolves to weighted specialties. When
  // both are given, `symptom` takes precedence over `q` (the curated mapping
  // is the more specific request); `specialty` still narrows the result set.
  symptom: z.string().trim().min(1).max(100).optional(),
  // Issue #496: matches a doctor who lists this language among any of
  // theirs; combinable with specialty/q/symptom and keyset pagination.
  language: languageTagSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().uuid().optional(),
  availableBefore: z.coerce.date().optional(),
}).strict();

export const updateDoctorProfileSchema = z
  .object({
    fullName: z.string().trim().min(1).max(200).optional(),
    timeZone: timeZoneSchema.optional(),
    // Issue #495.
    acceptingNewBookings: z.boolean().optional(),
    // Issue #496: normalised to lowercase and deduped on write.
    languages: z
      .array(languageTagSchema)
      .max(20)
      .transform((tags) => [...new Set(tags)])
      .optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.fullName !== undefined ||
      data.timeZone !== undefined ||
      data.acceptingNewBookings !== undefined ||
      data.languages !== undefined,
    {
      message: 'At least one of fullName, timeZone, acceptingNewBookings or languages must be provided.',
    },
  );

export const setDoctorSpecialtyVerificationSchema = z
  .object({
    status: z.enum(['pending', 'verified', 'rejected']),
    reviewer: z.string().optional(),
    rejectionReason: z.string().trim().max(200).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.status === 'rejected' && (!data.rejectionReason || data.rejectionReason.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Rejection reason is required when status is rejected.',
        path: ['rejectionReason'],
      });
    }
  });

export const verificationQueueQuerySchema = z
  .object({
    kind: z.enum(['profile', 'specialty']).optional(),
    specialty: z.string().trim().min(1).max(100).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().optional(),
  })
  .strict();

export const createSpecialtySchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    slug: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must consist of lowercase alphanumeric characters and hyphens')
      .optional(),
  })
  .strict();

// --- Symptom -> specialty mapping (issue #60) ----------------------------

export const symptomAutocompleteQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(100).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .strict();

export const createSymptomSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    slug: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must consist of lowercase alphanumeric characters and hyphens')
      .optional(),
  })
  .strict();

export const updateSymptomSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    isRetired: z.boolean().optional(),
  })
  .strict()
  .refine((data) => data.name !== undefined || data.isRetired !== undefined, {
    message: 'At least one field (name or isRetired) must be provided.',
  });

export const setSymptomSpecialtiesSchema = z
  .object({
    // PUT semantics: this is the complete mapping set. Weight is the mapping
    // strength, 1 (weak) .. 5 (strong) — the same range the migration's check
    // constraint enforces.
    mappings: z
      .array(
        z
          .object({
            specialtyId: z.string().uuid(),
            weight: z.number().int().min(1).max(5),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();

export const updateSpecialtySchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    isRetired: z.boolean().optional(),
    slug: z.string().optional(),
  })
  .strict()
  .refine((data) => data.name !== undefined || data.isRetired !== undefined, {
    message: 'At least one field (name or isRetired) must be provided.',
  });

/** Issue #366: optional `?nonEmpty=true` filter on the public specialty list. */
export const specialtyListQuerySchema = z
  .object({
    nonEmpty: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  })
  .strict();
