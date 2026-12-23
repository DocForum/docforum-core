import { z } from 'zod';

/**
 * `GET /lab-tests?q=&limit=` (issue #519).
 *
 * `q` is optional (unlike medications' required autocomplete) — the lab
 * test catalog is small enough that an empty query listing the whole
 * catalog is reasonable. `limit` is coerced so a non-numeric value fails
 * validation instead of silently producing `NaN` (which previously made
 * `slice(0, NaN)` return an empty array and the endpoint answer 200 with
 * no tests). Unknown query parameters are rejected (`.strict()`), matching
 * `GET /doctors`.
 */
export const searchLabTestsQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export const createLabTestSchema = z.object({
  code: z.string().trim().min(1).max(50),
  name: z.string().trim().min(1).max(200),
  specimenType: z.string().trim().min(1).max(100).nullable().optional(),
  category: z.string().trim().min(1).max(100).nullable().optional(),
});

export const updateLabTestSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  specimenType: z.string().trim().min(1).max(100).nullable().optional(),
  category: z.string().trim().min(1).max(100).nullable().optional(),
});
