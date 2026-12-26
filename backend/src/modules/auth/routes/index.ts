import { Router } from 'express';
import { authenticate, authenticateMfaEnrollmentOrAccess, requireRole } from '../../../middleware/auth';
import { requireAllowedOrigin } from '../../../middleware/csrf';
import { requireIfMatch } from '../../../middleware/optimistic-concurrency';
import { apiRateLimit } from '../../../middleware/rate-limit';
import * as authController from '../controllers';

export const authRouter = Router();

authRouter.post('/signup', authController.signup);
// Phase 8, issue #39: admin invite redemption (the admin invite itself is
// issued by `POST /admin/invites` in the users module).
authRouter.post('/signup-with-invite', authController.signupWithInvite);
authRouter.post('/login', authController.login);
// Phase 8, issue #509 — public password rules, built from the validator's
// own constants.
authRouter.get('/password-policy', authController.getPasswordPolicy);

// Phase 8, issue #36 — TOTP two-factor authentication.
// `/verify` is the second login step (the half-token is its credential).
// `/setup` + `/enable` accept a full access token OR the narrow
// `mfa_enrollment` token an admin gets when the config flag makes 2FA
// mandatory. `/status` + `/disable` need a real session.
authRouter.post('/2fa/setup', authenticateMfaEnrollmentOrAccess, authController.setupTwoFactor);
authRouter.post('/2fa/enable', authenticateMfaEnrollmentOrAccess, authController.enableTwoFactor);
authRouter.post('/2fa/verify', authController.verifyTwoFactor);
authRouter.get('/2fa/status', authenticate, authController.twoFactorStatus);
// Phase 8, issue #508 — replace recovery codes with a fresh set; only a
// current TOTP code is accepted (never a recovery code). Rate-limited like
// the other authenticated write routes (CodeQL js/missing-rate-limiting):
// each call verifies a TOTP code, so an unthrottled caller could brute-force
// codes or use it as a CPU amplifier.
authRouter.post('/2fa/recovery-codes', apiRateLimit, authenticate, authController.regenerateTwoFactorRecoveryCodes);
authRouter.post('/2fa/disable', authenticate, authController.disableTwoFactor);

// Phase 8, issue #34 — email verification.
authRouter.post('/verify-email', authController.verifyEmail);
authRouter.post('/verify-email/resend', authenticate, authController.resendVerificationEmail);

// Phase 8, issue #271 — change account email.
authRouter.post('/change-email/request', authenticate, authController.requestEmailChange);
authRouter.post('/change-email/confirm', authController.confirmEmailChange);

// Phase 6, issue #450 — the caller's phone number. GET returns the strong
// ETag that PATCH must send back in If-Match.
authRouter.get('/phone', apiRateLimit, authenticate, authController.getPhone);
authRouter.patch('/phone', apiRateLimit, authenticate, requireIfMatch, authController.updatePhone);

// Phase 8, issue #35 — admin escape hatch for a lock a legitimate user is
// stuck behind (a documented script would do too, but an endpoint is easier
// to use from the ops console and easier to test).
authRouter.post('/login-attempts/clear', authenticate, requireRole('admin'), authController.clearLoginAttempts);

// Cookie-authenticated routes (Phase 8, issue #37): `requireAllowedOrigin`
// rejects a request whose Origin is present and not on the allowlist, and
// both handlers additionally require an `X-CSRF-Token` header — matched
// against the claim inside the refresh token on /refresh, present on
// /logout. See middleware/csrf.ts for the choice and its justification.
authRouter.post('/refresh', requireAllowedOrigin, authController.refresh);
authRouter.post('/logout', requireAllowedOrigin, authController.logout);

// Password reset (Phase 8 #33) — both unauthenticated; possession of the
// emailed single-use token is the credential for the confirm step.
authRouter.post('/password-reset/request', authController.requestPasswordReset);
authRouter.post('/password-reset/confirm', authController.confirmPasswordReset);

// Phase 8, issue #270 — authenticated password change. Rate-limited like the
// other authenticated write routes (CodeQL js/missing-rate-limiting): a
// successful call also burns a bcrypt comparison via the re-auth step, so an
// unthrottled caller could otherwise use it as a CPU amplifier.
authRouter.post('/password', apiRateLimit, authenticate, authController.changePassword);

// Phase 9, issue #468 — let a signed-in user change their preferred language
// (`en`/`fr`, taken from the i18n module's list). Authenticated: it is always
// the caller's own preference. Rate-limited like the other authenticated write
// routes (CodeQL js/missing-rate-limiting).
authRouter.patch('/me/locale', apiRateLimit, authenticate, authController.updateLocale);

// Session management (Phase 8 #38). Note the ordering: `DELETE /sessions`
// (revoke all others) is registered before `DELETE /sessions/:id` — Express
// matches in registration order, and `/sessions` must not be read as an id.
authRouter.get('/sessions', authenticate, authController.listSessions);
authRouter.delete('/sessions', authenticate, authController.revokeOtherSessions);
authRouter.delete('/sessions/:id', authenticate, authController.revokeSession);

/** Admin routes for the auth module, mounted at `/admin` in app.ts. Session
 * administration acts on *another* user, so it doesn't belong under
 * `/auth`. */
export const adminAuthRouter = Router();

adminAuthRouter.delete('/users/:id/sessions', authenticate, requireRole('admin'), authController.revokeUserSessions);
