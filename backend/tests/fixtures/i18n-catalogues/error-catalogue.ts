// Fixture for tests/unit/check-i18n-catalogues.test.ts: the same shape as
// src/error-catalogue.ts, cut down to two codes.
export const ERROR_CATALOGUE = {
  EMAIL_NOT_VERIFIED: {
    status: 403,
    message: 'Verify your email address before continuing.',
  },
  NOT_FOUND: {
    status: 404,
    message: 'Not found.',
  },
} as const;
