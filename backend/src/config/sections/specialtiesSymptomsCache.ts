import { positiveNumber } from '../helpers';

export const specialtiesSymptomsCacheMaxAgeSeconds = positiveNumber(
  process.env.SPECIALTIES_SYMPTOMS_CACHE_MAX_AGE_SECONDS,
  300,
);

// Maximum age in seconds for public specialty and symptom list responses.
// Shorter than default HTTP caching to ensure admin edits are visible quickly.
// Configure via SPECIALTIES_SYMPTOMS_CACHE_MAX_AGE_SECONDS env var.
