import type { Request, Response } from 'express';
import * as authService from '../services';
import {
  changePasswordSchema,
  clearLoginAttemptsSchema,
  confirmEmailChangeSchema,
  loginSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  requestEmailChangeSchema,
  signupSchema,
  signupWithInviteSchema,
  totpCodeSchema,
  updateLocaleSchema,
  updatePhoneSchema,
  verifyEmailSchema,
  verifyTwoFactorSchema,
} from '../validation';
import { HttpError } from '../../../http-error';
import { config } from '../../../config';
import { readCsrfHeader } from '../../../middleware/csrf';
import { getParam } from '../../../request-params';
import { resolveLocale } from '../../../i18n';
import { auditActor } from '../../../middleware/request-id';
import { expectedVersion, setVersionEtag } from '../../../middleware/optimistic-concurrency';

const REFRESH_COOKIE = 'docforum_refresh';
const REFRESH_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30d — matches config.jwt.refreshTtl

// Refresh token travels as an httpOnly cookie — never in a JS-readable
// response field — so a stolen access token (which docforum-web keeps in
// memory, never localStorage) can't be paired with a stolen refresh token
// via the same XSS vector.
//
// Cookie attributes come from config.cookie (Phase 8, issue #37): genuinely
// environment-aware — `SameSite=None; Secure` in production, where
// docforum-web (GitHub Pages) and this API (Render) are different sites, and
// `SameSite=Lax`/insecure for local dev over plain http. See
// docs/adr/0003.
//
// Every route that mints a session (signup, login, refresh, 2FA verify,
// password change) goes through `sessionResponse`/`reissuedSessionResponse`,
// so a token pair reaches the client by exactly one path: the refresh token as
// this httpOnly cookie, the access and CSRF tokens in the JSON body.
function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, {
    ...config.cookie,
    httpOnly: true,
    maxAge: REFRESH_COOKIE_MAX_AGE_MS,
  });
}

/** Coarse request context for the session record — what makes "that other
 * device" recognizable in `GET /auth/sessions`. */
function sessionContext(req: Request): authService.SessionContext {
  return { ip: req.ip, userAgent: req.headers['user-agent'] };
}

function sessionResponse(res: Response, session: authService.AuthSession) {
  setRefreshCookie(res, session.refreshToken);
  // `csrfToken` is returned in the body, not as a readable cookie — see
  // middleware/csrf.ts for why a cross-site frontend can't use a cookie for
  // this. docforum-web keeps it in memory alongside the access token.
  res.status(200).json({
    user: session.user,
    accessToken: session.accessToken,
    csrfToken: session.csrfToken,
    sessionId: session.sessionId,
  });
}

/** `POST /auth/password` answers with a message *and* the caller's re-issued
 * pair: the tokenVersion bump killed the old access and CSRF tokens along
 * with the old refresh cookie, so the client needs the replacements in the
 * same response to stay signed in (#270). */
function reissuedSessionResponse(res: Response, session: authService.AuthSession) {
  setRefreshCookie(res, session.refreshToken);
  res.status(200).json({
    message: 'Password changed successfully.',
    user: session.user,
    accessToken: session.accessToken,
    csrfToken: session.csrfToken,
    sessionId: session.sessionId,
  });
}

export async function signup(req: Request, res: Response) {
  const input = signupSchema.parse(req.body);
  const session = await authService.signup(
    { ...input, locale: resolveLocale(undefined, req.headers['accept-language']) },
    sessionContext(req),
  );
  sessionResponse(res, session);
}

/** `GET /auth/password-policy` — public password rules (Phase 8, issue #509).
 * The only deliberate exception to the global `no-store`: it holds no user
 * data and may be cached briefly. */
export function getPasswordPolicy(_req: Request, res: Response) {
  res.set('Cache-Control', 'public, max-age=300');
  res.status(200).json(authService.getPasswordPolicy());
}

export async function login(req: Request, res: Response) {
  const input = loginSchema.parse(req.body);
  try {
    // Express's `req.ip` honours the `trust proxy` setting (app.ts) — it is
    // the whole reason the throttle keys on the IP the client believes it
    // is, rather than Render's proxy address (see config.trustProxy).
    const outcome = await authService.login({ ...input, ip: req.ip }, sessionContext(req));
    // Phase 8, issue #36: an enrolled user gets a half-authenticated token
    // here, not a session; an admin who must enrol gets the narrow
    // enrolment token. Neither is a cookie-bearing login.
    if ('mfaRequired' in outcome) {
      res.status(200).json(outcome);
      return;
    }
    if ('enrollmentRequired' in outcome) {
      res.status(200).json(outcome);
      return;
    }
    sessionResponse(res, outcome);
  } catch (err) {
    // Phase 8, issue #35: a throttled attempt must tell the client how long
    // to wait, both as a header and in the message (see LoginThrottledError).
    if (err instanceof authService.LoginThrottledError) {
      res.set('Retry-After', String(err.retryAfterSeconds));
    }
    throw err;
  }
}

/** Admin-only: clear a login lock/throttle bucket for an account or an IP.
 * Records an AuditEvent in the clear transaction. */
export async function clearLoginAttempts(req: Request, res: Response) {
  const { email, ip } = clearLoginAttemptsSchema.parse(req.body);
  const cleared = await authService.clearLoginAttempts({ email, ip }, auditActor(req));
  res.status(200).json({ cleared });
}

/**
 * Admin invite redemption (Phase 8, issue #39). Lives in the auth module
 * because it ends in a session, but the invite itself is the users module's
 * business — see `authService.signupWithInvite`, which calls that module's
 * service rather than touching its tables.
 */
export async function signupWithInvite(req: Request, res: Response) {
  const input = signupWithInviteSchema.parse(req.body);
  const session = await authService.signupWithInvite(input, sessionContext(req));
  sessionResponse(res, session);
}

export async function refresh(req: Request, res: Response) {
  const token = refreshCookieValue(req);
  if (!token) throw new HttpError('NO_REFRESH_TOKEN', 'No refresh token provided.');

  const session = await authService.refresh(token, readCsrfHeader(req));
  sessionResponse(res, session);
}

// Phase 8, issue #34.
export async function verifyEmail(req: Request, res: Response) {
  const { token } = verifyEmailSchema.parse(req.body);
  const result = await authService.verifyEmail(token);
  res.status(200).json({ emailVerifiedAt: result.emailVerifiedAt });
}

/** Authenticated on purpose: the resend target is the caller's own
 * account, so this endpoint can't be used to enumerate registered
 * addresses, and being logged in is exactly the state a user is in when
 * they need it (login is allowed while unverified). */
export async function resendVerificationEmail(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const result = await authService.resendVerificationEmail(req.user.id);
  res.status(200).json(result);
}

// Phase 8, issue #271 — change account email.
export async function requestEmailChange(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const input = requestEmailChangeSchema.parse(req.body);
  const result = await authService.requestEmailChange(req.user.id, input, auditActor(req), req.ip);
  res.status(200).json(result);
}

export async function confirmEmailChange(req: Request, res: Response) {
  const input = confirmEmailChangeSchema.parse(req.body);
  const result = await authService.confirmEmailChange(input, auditActor(req));
  res.status(200).json(result);
}

/**
 * Clears the refresh cookie.
 *
 * Logout is cookie-authenticated too, so it needs the same CSRF treatment —
 * but there's no session token to bind a CSRF token to here (the request
 * carries no access token), so the enforced layers are the Origin allowlist
 * (`requireAllowedOrigin` on the route) plus the requirement that the
 * `X-CSRF-Token` header be present. A cross-site HTML form can set neither,
 * so a forged logout is refused before it clears anything. The worst case if
 * it weren't — a forced sign-out — is why this is the one route where a
 * presence check is enough rather than a value match.
 */
export function logout(req: Request, res: Response) {
  if (!readCsrfHeader(req)) {
    throw new HttpError('CSRF_TOKEN_MISSING', 'Missing CSRF token. Send the csrfToken from your login response in the X-CSRF-Token header.');
  }
  res.clearCookie(REFRESH_COOKIE, config.cookie);
  res.status(204).send();
}

// Both reset endpoints answer identically for known and unknown emails —
// same status, same body, no branch on the result of the lookup. Rate
// limiting is the one intentional exception (429), and it fires before any
// account lookup, so it can't leak existence either.
export async function requestPasswordReset(req: Request, res: Response) {
  const { email } = passwordResetRequestSchema.parse(req.body);
  await authService.requestPasswordReset({ email, ip: req.ip ?? 'unknown' });
  res.status(202).json({
    message: 'If an account exists for that email, a password reset link has been sent.',
  });
}

export async function confirmPasswordReset(req: Request, res: Response) {
  const input = passwordResetConfirmSchema.parse(req.body);
  await authService.confirmPasswordReset(input);
  // The reset already killed every refresh token for this user
  // (tokenVersion bump) — clear the caller's cookie too so a browser that
  // still holds the old one isn't left sending a dead token.
  res.clearCookie(REFRESH_COOKIE, config.cookie);
  res.status(200).json({ message: 'Password updated. Please sign in with your new password.' });
}

/** `GET /auth/phone` — caller's phone number and version ETag (issue #450). */
export async function getPhone(req: Request, res: Response) {
  const view = await authService.getMyPhone(requireUserId(req));
  setVersionEtag(res, view.version);
  res.status(200).json(view);
}

/** `PATCH /auth/phone` — set or clear the caller's phone (issue #450). */
export async function updatePhone(req: Request, res: Response) {
  const { phone } = updatePhoneSchema.parse(req.body);
  const view = await authService.updateMyPhone(requireUserId(req), expectedVersion(req), phone);
  setVersionEtag(res, view.version);
  res.status(200).json(view);
}

/** `POST /auth/password` — Authenticated password change (Phase 8, issue #270). */
export async function changePassword(req: Request, res: Response) {
  const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
  const userId = requireUserId(req);
  const currentSessionId = authService.sessionIdFromRefreshToken(refreshCookieValue(req));
  try {
    await authService.changePassword(
      {
        userId,
        currentPassword,
        newPassword,
        ip: req.ip,
        currentSessionId,
      },
      auditActor(req),
    );

    // The tokenVersion bump invalidated every token issued before it, the
    // caller's own included. When this request carried a session cookie, give
    // that same session a fresh pair so the caller stays signed in (#270).
    if (currentSessionId) {
      reissuedSessionResponse(res, await authService.reissueCallerSession(userId, currentSessionId));
      return;
    }

    res.status(200).json({ message: 'Password changed successfully.' });
  } catch (err) {
    if (err instanceof authService.LoginThrottledError) {
      res.set('Retry-After', String(err.retryAfterSeconds));
    }
    throw err;
  }
}

// --- TOTP two-factor authentication (Phase 8, issue #36) ----------------

/** `POST /auth/2fa/setup` — returns the otpauth URI and the secret once. */
export async function setupTwoFactor(req: Request, res: Response) {
  const setup = await authService.startTwoFactorSetup(requireUserId(req));
  res.status(200).json(setup);
}

/** `POST /auth/2fa/enable` — confirms with the first code and returns the
 * ten single-use recovery codes (the only time they're visible). */
export async function enableTwoFactor(req: Request, res: Response) {
  const { code } = totpCodeSchema.parse(req.body);
  const enrolment = await authService.enableTwoFactor(requireUserId(req), code);
  res.status(200).json(enrolment);
}

/** `POST /auth/2fa/verify` — the second login step: half-token + code in,
 * real session out. Unauthenticated by design; the half-token is the
 * credential, and it can be used here and nowhere else. */
export async function verifyTwoFactor(req: Request, res: Response) {
  const { mfaToken, code } = verifyTwoFactorSchema.parse(req.body);
  const session = await authService.verifySecondFactorLogin(mfaToken, code, sessionContext(req));
  sessionResponse(res, session);
}

export async function twoFactorStatus(req: Request, res: Response) {
  const status = await authService.getTwoFactorStatus(requireUserId(req));
  res.status(200).json(status);
}

/** `POST /auth/2fa/recovery-codes` — replaces recovery codes after a fresh
 * TOTP code (Phase 8, issue #508). */
export async function regenerateTwoFactorRecoveryCodes(req: Request, res: Response) {
  const { code } = totpCodeSchema.parse(req.body);
  const result = await authService.regenerateTwoFactorRecoveryCodes(requireUserId(req), code, auditActor(req));
  res.status(200).json(result);
}

/** `POST /auth/2fa/disable` — requires a current code or recovery code. */
export async function disableTwoFactor(req: Request, res: Response) {
  const { code } = totpCodeSchema.parse(req.body);
  await authService.disableTwoFactor(requireUserId(req), code);
  res.status(204).send();
}

/** `PATCH /auth/me/locale` — change the preferred language (Phase 9, issue
 * #468). Answers `{ locale, version }`; see `authService.updateLocale` for
 * when the new value reaches error messages (next refresh) and emails
 * (immediately). */
export async function updateLocale(req: Request, res: Response) {
  const { locale } = updateLocaleSchema.parse(req.body);
  const result = await authService.updateLocale(requireUserId(req), locale);
  res.status(200).json(result);
}

// --- Session management (Phase 8 #38) -----------------------------------

function refreshCookieValue(req: Request): string | undefined {
  return (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];
}

function requireUserId(req: Request): string {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  return req.user.id;
}

export async function listSessions(req: Request, res: Response) {
  const sessions = await authService.listSessions({
    userId: requireUserId(req),
    currentSessionId: authService.sessionIdFromRefreshToken(refreshCookieValue(req)),
  });
  res.status(200).json(sessions);
}

/** Revokes one of the caller's own sessions. A session id belonging to
 * someone else is simply not found (404) — scoped update, and no signal
 * about whether that id exists. */
export async function revokeSession(req: Request, res: Response) {
  const currentSessionId = authService.sessionIdFromRefreshToken(refreshCookieValue(req));
  const result = await authService.revokeSession({
    userId: requireUserId(req),
    sessionId: getParam(req, 'id'),
    currentSessionId,
  });

  if (!result.revoked) throw new HttpError('SESSION_NOT_FOUND', 'Session not found.');
  // Revoking the session you're using has to clear the cookie in the same
  // response, or the browser keeps sending a dead refresh token.
  if (result.wasCurrent) res.clearCookie(REFRESH_COOKIE, config.cookie);
  res.status(204).send();
}

/** "Sign out everywhere else" — keeps the caller's current session. */
export async function revokeOtherSessions(req: Request, res: Response) {
  const revoked = await authService.revokeOtherSessions({
    userId: requireUserId(req),
    currentSessionId: authService.sessionIdFromRefreshToken(refreshCookieValue(req)),
  });
  res.status(200).json({ revoked });
}

/** Admin: revoke every session a given user has. Mounted under /admin, not
 * /auth — it acts on someone else's sessions. */
export async function revokeUserSessions(req: Request, res: Response) {
  const revoked = await authService.revokeAllUserSessions(getParam(req, 'id'), auditActor(req));
  res.status(200).json({ revoked });
}
