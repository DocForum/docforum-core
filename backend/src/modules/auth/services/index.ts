// Auth services — the only exported surface other modules (and this
// module's own controllers) may call. Never import repositories/* from
// outside this module.
import { config } from '../../../config';
import { HttpError } from '../../../http-error';
import { logger } from '../../../logger';
import { prisma } from '../../../db/prisma-client';
import * as auditService from '../../audit/services';
import type { AuditActor } from '../../audit/services';
import {
  anonymizeUser,
  consumeVerificationToken,
  createSelfServeUser,
  deleteAnonymizedUser,
  deleteLoginAttemptBucket,
  deleteVerificationTokensForUser,
  findLatestVerificationToken,
  findUserByEmail,
  findUserById,
  findVerificationTokenByHash,
  markUserEmailVerified,
  replaceVerificationToken,
  updateUserLocale,
  updateUserPhone,
} from '../repositories';
import { hashPassword, verifyPassword, validatePasswordStrength } from './password';
import { signAccessToken, signMfaToken, signRefreshToken, verifyMfaToken, verifyRefreshToken } from './tokens';
import { assertSessionUsable, recordSessionUse, startSession, type SessionContext } from './sessions';
import { generateVerificationToken, hashVerificationToken } from './verification-tokens';
import { sendEmail } from './email-dispatcher';
import {
  LoginThrottledError,
  checkLoginThrottle,
  emailThrottleKey,
  normalizeClientIp,
  registerFailedLogin,
  resetLoginThrottle,
} from './login-throttle';
import { csrfTokensMatch, generateCsrfToken } from '../../../middleware/csrf';
import { redeemAdminInvite } from '../../users/services';
import type { PatientExportSection } from '../../patients/services';
import type { Locale } from '../../../i18n';
import { formatMessage, isSupportedLocale, resolveLocale } from '../../../i18n';
import { versionConflict } from '../../../middleware/optimistic-concurrency';
import { normalizedPhone } from '../../../config/sections/notifications';
import { optSmsOut } from '../../notifications/services';
import * as twoFactor from './two-factor';
import { randomBytes } from 'node:crypto';
import type { Prisma, Role } from '@prisma/client';

// Re-exported so middleware/auth.ts (shared infra, not a peer module) can
// verify tokens through this module's service surface rather than
// reaching into services/tokens.ts directly.
export { verifyAccessToken, verifyMfaToken } from './tokens';
export type { AccessTokenPayload, MfaTokenPayload } from './tokens';

// TOTP two-factor authentication (Phase 8, issue #36). The controllers and
// tests go through this module's surface, not services/two-factor.ts.
export {
  disable as disableTwoFactor,
  enable as enableTwoFactor,
  getTwoFactorStatus,
  regenerateRecoveryCodes as regenerateTwoFactorRecoveryCodes,
  startSetup as startTwoFactorSetup,
} from './two-factor';
export type { TwoFactorEnrolment, TwoFactorSetup, TwoFactorStatus } from './two-factor';

/** Recipient lookup exposed for notification adapters; notifications never
 * read the identity tables directly across the module boundary. */
export async function getNotificationRecipient(userId: string) {
  const user = await findUserById(userId);
  return user ? { email: user.email, phone: user.phone, locale: user.locale ?? 'en' } : null;
}

const E164_PHONE = /^\+[1-9]\d{7,14}$/;

export interface PhoneView {
  phone: string | null;
  version: number;
}

function requireActiveUser<T extends { deletedAt: Date | null; deactivatedAt: Date | null }>(
  user: T | null,
): asserts user is T {
  if (!user || user.deletedAt) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  if (user.deactivatedAt) throw new HttpError('ACCOUNT_DEACTIVATED', 'This account has been deactivated.');
}

/** Normalise with the shared SMS helper, then require E.164. */
export function parseE164Phone(value: string): string {
  const normalised = normalizedPhone(value.trim());
  if (!E164_PHONE.test(normalised)) {
    throw new HttpError('INVALID_PHONE', 'Phone number must be a valid E.164 number.');
  }
  return normalised;
}

export async function getMyPhone(userId: string): Promise<PhoneView> {
  const user = await findUserById(userId);
  requireActiveUser(user);
  return { phone: user.phone, version: user.version };
}

/** Sets or clears `User.phone`. A changed or cleared number opts the old
 * number out of SMS; the new number starts without consent (issue #450).
 * Ownership of the number is not verified here. */
export async function updateMyPhone(
  userId: string,
  version: number,
  phone: string | null,
): Promise<PhoneView> {
  const user = await findUserById(userId);
  requireActiveUser(user);

  const nextPhone = phone === null ? null : parseE164Phone(phone);
  const previousPhone = user.phone;
  const previousNormalised = previousPhone ? normalizedPhone(previousPhone) : null;

  const updated = await updateUserPhone(userId, version, nextPhone);
  if (!updated) throw versionConflict();

  if (previousNormalised && previousNormalised !== nextPhone) {
    await optSmsOut(userId, previousNormalised);
  }

  return { phone: updated.phone, version: updated.version };
}

// Password reset (Phase 8 #33) lives in its own file; re-exported here so
// controllers keep calling a single service surface.
export {
  confirmPasswordReset,
  hashResetToken,
  requestPasswordReset,
  resetPasswordResetRateLimits,
  type ConfirmPasswordResetInput,
  type RequestPasswordResetInput,
} from './password-reset';

// Email change (Phase 8, issue #271)
export {
  requestEmailChange,
  confirmEmailChange,
  type RequestEmailChangeInput,
  type ConfirmEmailChangeInput,
} from './email-change';

// Hashing is auth's business (issue #14): the admin-only facility-creation
// path in the facilities module hashes the initial password through this
// service surface rather than depending on bcrypt directly.
export {
  getPasswordPolicy,
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  isCommonPassword,
  MAX_PASSWORD_BYTES,
  MIN_PASSWORD_LENGTH,
} from './password';

export {
  assertSessionUsable,
  listSessions,
  recordSessionUse,
  revokeAllUserSessions,
  revokeOtherSessions,
  revokeSession,
  startSession,
  type SessionContext,
  type SessionSummary,
} from './sessions';

// Re-exported for the same reason: tests (and, at Phase 6, the provider
// integration) replace the outbound email sender through this module's
// service surface, not by importing the dispatcher file directly.
export { setEmailSender, resetEmailSender } from './email-dispatcher';
export type { EmailMessage, EmailSender } from './email-dispatcher';
// Login throttling (Phase 8, issue #35) — the login controller needs the
// error type to set a `Retry-After` header, and src/server.ts runs the
// cleanup job. Both go through this module's service surface.
export { LoginThrottledError, clearLoginAttempts, pruneLoginAttempts } from './login-throttle';

// Auth-artifact retention (Phase 8, issue #276), run by
// src/jobs/auth-token-prune.ts.
export {
  pruneExpiredPasswordResetTokens,
  pruneExpiredVerificationTokens,
  pruneRevokedRefreshSessions,
  type TokenPruneOptions,
} from './token-prune';
export type { ThrottleDecision } from './login-throttle';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: Role;
  locale: string;
  // Phase 8, issue #34 — exposed so docforum-web can gate booking UI on it
  // without a second round trip. The server-side guard is the real
  // enforcement point (`assertEmailVerified`).
  emailVerifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthSession {
  user: AuthenticatedUser;
  accessToken: string;
  refreshToken: string;
  /** Phase 8, issue #37 — handed to the client in the response body so it can
   * echo it back in the `X-CSRF-Token` header on cookie-authenticated routes.
   * It deliberately is NOT a JS-readable cookie: docforum-web is a different
   * site from this API, so it couldn't read one. */
  csrfToken: string;
  /** The refresh-session id this pair belongs to (Phase 8 #38) — lets the
   * client mark its own entry in `GET /auth/sessions` as "this device". */
  sessionId: string;
}

function toPublicUser(user: {
  id: string;
  email: string;
  role: Role;
  locale?: string;
  emailVerifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): AuthenticatedUser {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    locale: user.locale ?? 'en',
    emailVerifiedAt: user.emailVerifiedAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function issueTokensForSession(
  user: { id: string; role: Role; tokenVersion?: number; locale?: string },
  sessionId: string,
): { accessToken: string; refreshToken: string; csrfToken: string } {
  const payload = { sub: user.id, role: user.role, tv: user.tokenVersion ?? 0, locale: user.locale ?? 'en' };
  // A fresh CSRF token per session, and per rotation — bound into the
  // refresh token so verifying it needs no server-side state (issue #37).
  const csrfToken = generateCsrfToken();
  // `sid` rides on the refresh token only: access tokens stay stateless so
  // no protected request needs a session lookup (issue #38's "no write
  // hot-spot" requirement).
  return {
    accessToken: signAccessToken(payload),
    refreshToken: signRefreshToken({ ...payload, csrf: csrfToken, sid: sessionId }),
    csrfToken,
  };
}

/** Starts a new session (one per login) and issues its first token pair. */
async function issueNewSession(
  user: { id: string; role: Role; tokenVersion?: number; locale?: string },
  context: SessionContext,
): Promise<{ accessToken: string; refreshToken: string; csrfToken: string; sessionId: string }> {
  const session = await startSession({ userId: user.id, ...context });
  return { ...issueTokensForSession(user, session.id), sessionId: session.id };
}

export interface SignupInput {
  role: Extract<Role, 'patient' | 'doctor'>;
  email: string;
  password: string;
  fullName: string;
  locale?: Locale;
  timeZone?: string;
}

export async function signup(input: SignupInput, context: SessionContext = {}): Promise<AuthSession> {
  validatePasswordStrength(input.password);
  // Facility accounts are admin-invited only (PRD OQ-2) — enforced here,
  // not just in docforum-web's UI. `Extract<Role, 'patient'|'doctor'>` on
  // the type already narrows this at compile time; this is the runtime
  // guard for a request that bypasses the frontend entirely.
  if (input.role !== 'patient' && input.role !== 'doctor') {
    throw new HttpError('SIGNUP_ROLE_NOT_ALLOWED', 'Self-serve signup is only available for patient or doctor accounts.');
  }

  const existing = await findUserByEmail(input.email);
  if (existing) {
    throw new HttpError('EMAIL_TAKEN', 'An account with this email already exists.');
  }

  const passwordHash = await hashPassword(input.password);
  const user = await createSelfServeUser({
    email: input.email,
    passwordHash,
    role: input.role,
    fullName: input.fullName,
    locale: input.locale,
    timeZone: input.timeZone,
  });

  // Phase 8, issue #34: the account is created and usable for browsing
  // immediately, but unverified — mutating routes that depend on a
  // trustworthy contact address are gated by `assertEmailVerified` until
  // the link is redeemed.
  await issueEmailVerification(user);

  const tokens = await issueNewSession(user, context);
  return { user: toPublicUser(user), ...tokens };
}

/**
 * Redeems an admin invite and signs the new admin in (Phase 8, issue #39).
 *
 * The invite itself belongs to the users module — this module only hashes
 * the password and issues the session, calling that module's service rather
 * than its repository (AGENTS.md hard rule 4).
 */
export interface SignupWithInviteInput {
  token: string;
  email: string;
  password: string;
}

export async function signupWithInvite(input: SignupWithInviteInput, context: SessionContext = {}): Promise<AuthSession> {
  validatePasswordStrength(input.password);
  const passwordHash = await hashPassword(input.password);
  const user = await redeemAdminInvite({ token: input.token, email: input.email, passwordHash });

  const tokens = await issueNewSession(user, context);
  return {
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      locale: user.locale,
      // No verification email is sent on the invite path — the invite itself
      // is the admin-vetted proof of address, so this stays null rather than
      // claiming a verification that never happened.
      emailVerifiedAt: null,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    },
    ...tokens,
  };
}

/**
 * Changes the caller's preferred language (Phase 9, issue #468).
 *
 * The value is checked against the i18n module's own list, so validation can
 * never drift from the catalogues. Everything that reads `User.locale` from
 * the database — verification and reset emails, notifications, the exported
 * account section — uses the new value on the next read, so emails sent from
 * now on are already in the new language.
 *
 * Error messages do NOT change immediately: the error handler resolves the
 * request's language from the access token (`req.user.locale`), and existing
 * access tokens carry the old value until they are replaced. The change
takes effect for error messages on the next `POST /auth/refresh` (or the next
 * login), at most one access-token TTL away. `tokenVersion` is deliberately
 * not bumped: changing a display preference must not sign the user out.
 */
export interface UpdateLocaleResult {
  locale: Locale;
  version: number;
}

export async function updateLocale(userId: string, locale: string): Promise<UpdateLocaleResult> {
  const normalized = locale.trim().toLowerCase();
  if (!isSupportedLocale(normalized)) {
    throw new HttpError(
      'UNSUPPORTED_LOCALE',
      'That language is not supported. Supported languages are English and French.',
    );
  }

  const updated = await updateUserLocale(userId, normalized);
  if (!updated) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');

  return { locale: updated.locale as Locale, version: updated.version };
}

export interface LoginInput {
  email: string;
  password: string;
  /** Client IP as Express resolved it (see TRUST_PROXY in config). Optional
   * so non-HTTP callers/tests can omit it — the IP bucket is then simply
   * not tracked for that attempt. */
  ip?: string | null;
}

/** A real bcrypt hash (of a random string nobody knows) that a login for a
 * non-existent address is compared against. Without it, an unknown email
 * returns in ~0ms while a known one spends ~300ms in bcrypt — a timing
 * side channel that answers "does this account exist?" even though the
 * response body is identical. */
const ABSENT_ACCOUNT_HASH = '$2b$12$z8J5gwFm9TiwC.YpeD6yguMkgakFPA8egT1KEKYiaeVkmb3CHRGXu';

/**
 * What `POST /auth/login` returns (Phase 8, issue #36).
 *
 * A normal login is an {@link AuthSession}. A user with 2FA enabled gets a
 * half-authenticated `mfa_pending` token instead; an admin for whom the
 * config flag makes 2FA mandatory but who hasn't enrolled gets an
 * `mfa_enrollment` token that can only reach the setup/enable endpoints.
 * Neither half-token is accepted by `authenticate`.
 */
export type LoginOutcome =
  | AuthSession
  | { mfaRequired: true; mfaToken: string }
  | { enrollmentRequired: true; enrollmentToken: string };

export async function login(input: LoginInput, context: SessionContext = {}): Promise<LoginOutcome> {
  const throttleKeys = {
    emailKey: emailThrottleKey(input.email),
    ipKey: normalizeClientIp(input.ip),
  };

  // Before the password is even looked at: a locked or backing-off bucket is
  // refused identically for a real and a non-existent address (issue #35).
  const gate = await checkLoginThrottle(throttleKeys);
  if (gate.blocked) {
    // Still counted: backoff starts below the lock threshold, so if gated
    // attempts weren't recorded the lock could never be reached. These are
    // failed attempts either way (no credential was accepted).
    const afterFailure = await registerFailedLogin(throttleKeys);
    throw new LoginThrottledError(Math.max(gate.retryAfterSeconds, afterFailure.retryAfterSeconds));
  }

  const user = await findUserByEmail(input.email);
  // Same message whether the email doesn't exist or the password is wrong —
  // and the same *cost*, hence the dummy comparison for an absent account.
  const valid = await verifyPassword(input.password, user?.passwordHash ?? ABSENT_ACCOUNT_HASH);
  // `deletedAt` (issue #41): a deleted account's password is already
  // unusable and its address is a tombstone, so this is defence in depth —
  // and it answers exactly like a wrong password.
  if (!user || !valid || user.deletedAt) {
    const afterFailure = await registerFailedLogin(throttleKeys);
    if (afterFailure.blocked) throw new LoginThrottledError(afterFailure.retryAfterSeconds);
    throw new HttpError('INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  await resetLoginThrottle(throttleKeys.emailKey);

  // Checked *after* the password: a deactivated account must not be
  // distinguishable from a non-existent one without knowing the password
  // (Phase 8, issue #39).
  if (user.deactivatedAt) {
    throw new HttpError('ACCOUNT_DEACTIVATED', 'This account has been deactivated. Contact an administrator.');
  }

  // Phase 8, issue #36: a second factor replaces the session for this step.
  // Checked after the password and the account-state gates, so an attacker
  // without the password learns nothing about whether 2FA is on.
  if (user.totpEnabledAt) {
    return {
      mfaRequired: true,
      mfaToken: signMfaToken({
        sub: user.id,
        role: user.role,
        tv: user.tokenVersion,
        typ: 'mfa_pending',
      }),
    };
  }
  // Mandatory admin enrolment: no full session until an authenticator is set
  // up. The token is deliberately narrow — only setup/enable accept it.
  if (user.role === 'admin' && config.twoFactor.requireForAdmin) {
    return {
      enrollmentRequired: true,
      enrollmentToken: signMfaToken({
        sub: user.id,
        role: user.role,
        tv: user.tokenVersion,
        typ: 'mfa_enrollment',
      }),
    };
  }

  const tokens = await issueNewSession(user, context);
  return { user: toPublicUser(user), ...tokens };
}

/**
 * The second login step for an enrolled user (Phase 8, issue #36): swaps the
 * `mfa_pending` token plus a TOTP/recovery code for a real session.
 *
 * Every state check the password step made is repeated here — the half-token
 * is a bearer credential for ~5 minutes, and between the two steps the
 * account could have been deactivated, deleted or had its token version
 * bumped by a password reset.
 */
export async function verifySecondFactorLogin(
  mfaToken: string,
  code: string,
  context: SessionContext = {},
): Promise<AuthSession> {
  let payload;
  try {
    payload = verifyMfaToken(mfaToken, 'mfa_pending');
  } catch {
    throw new HttpError('INVALID_MFA_TOKEN', 'Invalid or expired two-factor token. Sign in again.');
  }

  await assertActiveSession(payload.sub, payload.iat);
  const user = await findUserById(payload.sub);
  if (!user || user.deletedAt) throw new HttpError('INVALID_MFA_TOKEN', 'Invalid or expired two-factor token.');
  if ((payload.tv ?? 0) !== user.tokenVersion) {
    throw new HttpError('INVALID_MFA_TOKEN', 'Invalid or expired two-factor token. Sign in again.');
  }
  if (!user.totpEnabledAt || !user.totpSecret) {
    throw new HttpError('MFA_NOT_ENABLED', 'Two-factor authentication is not enabled for this account.');
  }

  await twoFactor.verifySecondFactor(user.id, code);

  const tokens = await issueNewSession(user, context);
  return { user: toPublicUser(user), ...tokens };
}

// --- Email verification (Phase 8, issue #34) -----------------------------

/** Mints a fresh token, retires any outstanding one, and hands the link to
 * the email dispatcher. The raw token is never persisted and never logged. */
async function issueEmailVerification(user: { id: string; email: string; locale?: string }): Promise<void> {
  const token = generateVerificationToken();
  const expiresAt = new Date(Date.now() + config.auth.emailVerification.tokenTtlMinutes * 60_000);

  await replaceVerificationToken({ userId: user.id, tokenHash: hashVerificationToken(token), expiresAt });

  const link = `${config.auth.emailVerification.landingUrl}?token=${encodeURIComponent(token)}`;
  const locale = resolveLocale(user.locale);
  const minutes = config.auth.emailVerification.tokenTtlMinutes;
  try {
    await sendEmail({
      to: user.email,
      subject: formatMessage(locale, 'notifications.emailVerification.subject'),
      text: formatMessage(locale, 'notifications.emailVerification.body', { minutes, link }),
    });
  } catch (err) {
    // A provider hiccup must not fail signup — the account exists and is
    // usable, and the user can hit resend. Logged without the message body.
    logger.error('[auth] verification email dispatch failed');
  }
}

export interface VerifyEmailResult {
  emailVerifiedAt: Date;
}

export async function verifyEmail(rawToken: string): Promise<VerifyEmailResult> {
  const record = await findVerificationTokenByHash(hashVerificationToken(rawToken));
  if (!record) {
    throw new HttpError('INVALID_VERIFICATION_TOKEN', 'Invalid email verification token.');
  }
  if (record.consumedAt) {
    throw new HttpError(
      'INVALID_VERIFICATION_TOKEN',
      'This verification link has already been used. Request a new one if your email is still unverified.');
  }
  if (record.expiresAt.getTime() <= Date.now()) {
    throw new HttpError('VERIFICATION_TOKEN_EXPIRED', 'This verification link has expired. Request a new one.');
  }

  const now = new Date();
  // Conditional, not read-then-write — two tabs redeeming the same link
  // must not both report success.
  const consumed = await consumeVerificationToken(record.id, now);
  if (!consumed) {
    throw new HttpError('INVALID_VERIFICATION_TOKEN', 'This verification link has already been used.');
  }

  const user = await markUserEmailVerified(record.userId, now);
  return { emailVerifiedAt: user.emailVerifiedAt ?? now };
}

export interface ResendVerificationResult {
  resendAfterSeconds: number;
}

/** Rate-limited so an unverified account can't be used to flood an inbox.
 * Account-scoped rather than IP-scoped on purpose, and the endpoint is
 * authenticated, so it can't be used to probe which addresses exist. */
export async function resendVerificationEmail(userId: string): Promise<ResendVerificationResult> {
  const user = await findUserById(userId);
  if (!user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');

  if (user.emailVerifiedAt) {
    throw new HttpError('EMAIL_ALREADY_VERIFIED', 'This email address is already verified.');
  }

  const intervalSeconds = config.auth.emailVerification.resendIntervalSeconds;
  const latest = await findLatestVerificationToken(userId);
  if (latest) {
    const waitedSeconds = (Date.now() - latest.createdAt.getTime()) / 1000;
    if (waitedSeconds < intervalSeconds) {
      throw new HttpError(
        'EMAIL_VERIFICATION_RATE_LIMITED',
        `Please wait ${Math.ceil(intervalSeconds - waitedSeconds)}s before requesting another verification email.`);
    }
  }

  await issueEmailVerification(user);
  return { resendAfterSeconds: intervalSeconds };
}

/** The enforcement point for "unverified accounts can log in and browse, but
 * not book or pay" (issue #34). Deliberately a DB read rather than a claim
 * baked into the access token: verifying in another tab then takes effect
 * immediately instead of after the token's 15-minute TTL. */
export async function assertEmailVerified(userId: string): Promise<void> {
  const user = await findUserById(userId);
  if (!user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  if (!user.emailVerifiedAt) {
    throw new HttpError('EMAIL_NOT_VERIFIED', 'Verify your email address before continuing.');
  }
}

/**
 * Exchanges the refresh cookie for a new session.
 *
 * `csrfToken` is the `X-CSRF-Token` header value (Phase 8, issue #37),
 * checked against the claim inside the presented refresh token. The cookie
 * is verified first so a garbage/missing cookie is still a 401, and a
 * *valid* cookie without a matching CSRF token is a 403.
 */
export async function refresh(refreshToken: string, csrfToken?: string | null): Promise<AuthSession> {
  let payload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    throw new HttpError('INVALID_REFRESH_TOKEN', 'Invalid or expired refresh token.');
  }

  if (!payload.csrf || !csrfToken || !csrfTokensMatch(csrfToken, payload.csrf)) {
    throw new HttpError(
      'CSRF_TOKEN_MISSING',
      'Missing or invalid CSRF token. Send the csrfToken from your login response in the X-CSRF-Token header.');
  }

  const user = await findUserById(payload.sub);
  // A deleted account (issue #41) can't refresh its way back in.
  if (!user || user.deletedAt) throw new HttpError('INVALID_REFRESH_TOKEN', 'Invalid or expired refresh token.');

  // Deactivated accounts can't refresh out of their deactivation, and a
  // session revoked by deactivation/reactivation can't come back to life
  // through a refresh cookie either (Phase 8, issue #39).
  if (user.deactivatedAt) throw new HttpError('ACCOUNT_DEACTIVATED', 'This account has been deactivated.');

  // `tv` check: a password reset (or anything else that bumps
  // `User.tokenVersion`) kills every refresh token issued before it. Tokens
  // predating this field carry no `tv` and read as version 0, which is
  // exactly right — they stay valid only while the user has never had a
  // version bump.
  if ((payload.tv ?? 0) !== user.tokenVersion) {
    throw new HttpError('INVALID_REFRESH_TOKEN', 'Invalid or expired refresh token.');
  }

  if (isSessionRevoked(user.sessionsInvalidatedAt, payload.iat)) {
    throw new HttpError('SESSION_REVOKED', 'Your session has been revoked. Please sign in again.');
  }

  // Tokens minted before session records existed carry no `sid` and are
  // rejected: the migration logs existing sessions out once, which is the
  // honest trade for actually having a revocation store.
  if (!payload.sid) throw new HttpError('INVALID_REFRESH_TOKEN', 'Invalid or expired refresh token.');

  await assertSessionUsable({ sessionId: payload.sid, userId: user.id });
  await recordSessionUse(payload.sid);

  // Rotation keeps the same session (same family, same `sid`) — a new
  // session row per refresh would make "list my sessions" useless.
  const tokens = issueTokensForSession(user, payload.sid);
  return { user: toPublicUser(user), ...tokens, sessionId: payload.sid };
}

/** The session id behind a refresh cookie, for endpoints that need to know
 * which of the caller's sessions is the current one. Returns undefined for
 * a missing/unverifiable cookie rather than throwing — "which session am
 * I" is never the reason a request should fail. */
export function sessionIdFromRefreshToken(refreshToken: string | undefined): string | undefined {
  if (!refreshToken) return undefined;
  try {
    return verifyRefreshToken(refreshToken).sid;
  } catch {
    return undefined;
  }
}

/**
 * Guards every authenticated request (Phase 8, issue #39). The access token
 * is otherwise stateless, so a deactivated account's token would keep
 * working for up to 15 minutes; this is the DB read that closes that gap.
 *
 * Deliberately narrow: it answers "is this account still active, and was
 * this token issued after the last deactivation/reactivation", not "is this
 * token on a revocation list" — a general revocation list is issue #18 and
 * is still unbuilt. Because it's a per-request read, tokens carrying no
 * `iat` are treated as revoked once `sessionsInvalidatedAt` is set (fail
 * closed).
 */
export async function assertActiveSession(userId: string, issuedAtSeconds?: number): Promise<void> {
  const user = await findUserById(userId);
  if (!user) throw new HttpError('INVALID_ACCESS_TOKEN', 'Invalid or expired access token.');
  if (user.deactivatedAt) throw new HttpError('ACCESS_TOKEN_ACCOUNT_DEACTIVATED', 'This account has been deactivated.');
  if (isSessionRevoked(user.sessionsInvalidatedAt, issuedAtSeconds)) {
    throw new HttpError('SESSION_REVOKED', 'Your session has been revoked. Please sign in again.');
  }
}

function isSessionRevoked(sessionsInvalidatedAt: Date | null, issuedAtSeconds: number | undefined): boolean {
  if (!sessionsInvalidatedAt) return false;
  // `iat` has second precision, so a token minted in the same second as the
  // invalidation counts as revoked — the safe direction.
  return (issuedAtSeconds ?? 0) * 1000 < sessionsInvalidatedAt.getTime();
}

/** This module's contribution to the patient data export (issue #40): the
 * login identity itself. Explicit allowlist — never the password hash, and
 * no verification/throttle bookkeeping. */
export const accountExportSection: PatientExportSection = {
  name: 'account',
  version: 1,
  async *pages(subject) {
    const user = await findUserById(subject.userId);
    if (!user) return;
    yield [
      {
        id: user.id,
        email: user.email,
        phone: user.phone,
        role: user.role,
        emailVerifiedAt: user.emailVerifiedAt,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    ];
  },
};
// --- Account deletion (Phase 8, issue #41, docs/adr/0010) ----------------
// The patients module orchestrates `DELETE /patients/me`; this module owns
// everything about the login identity it touches.

/**
 * Re-confirms the caller's password for a destructive action. Shares the
 * login throttle's per-account bucket: a locked account is refused before
 * the hash is compared, and a wrong password counts as a failed login — so
 * a stolen access token can't be used to brute-force the password here.
 */
export async function confirmPassword(userId: string, password: string, ip?: string | null): Promise<void> {
  const user = await findUserById(userId);
  if (!user || user.deletedAt) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  if (user.deactivatedAt) throw new HttpError('ACCOUNT_DEACTIVATED', 'This account has been deactivated.');

  const throttleKeys = { emailKey: emailThrottleKey(user.email), ipKey: normalizeClientIp(ip) };
  const gate = await checkLoginThrottle(throttleKeys);
  if (gate.blocked) {
    const afterFailure = await registerFailedLogin(throttleKeys);
    throw new LoginThrottledError(Math.max(gate.retryAfterSeconds, afterFailure.retryAfterSeconds));
  }

  if (!(await verifyPassword(password, user.passwordHash))) {
    const afterFailure = await registerFailedLogin(throttleKeys);
    if (afterFailure.blocked) throw new LoginThrottledError(afterFailure.retryAfterSeconds);
    throw new HttpError('PASSWORD_CONFIRMATION_FAILED', 'Password confirmation failed.');
  }
}

export interface ChangePasswordInput {
  userId: string;
  currentPassword: string;
  newPassword: string;
  ip?: string | null;
  currentSessionId?: string;
}

/**
 * Authenticated password change (Phase 8, issue #270).
 * Re-authenticates the current password via the throttled `confirmPassword` path,
 * rejects new passwords that equal the current one, updates `passwordHash`,
 * bumps `tokenVersion`, and revokes all other active sessions while keeping
 * the caller's own session row alive. The bumper also invalidates the
 * caller's own tokens, so the caller re-issues its pair afterwards through
 * `reissueCallerSession` — this function returns no session material.
 */
export async function changePassword(
  input: ChangePasswordInput,
  actor?: AuditActor,
): Promise<{ tokenVersion: number }> {
  if (input.currentPassword === input.newPassword) {
    throw new HttpError('PASSWORD_UNCHANGED', 'New password must be different from current password.');
  }

  const user = await findUserById(input.userId);
  if (!user || user.deletedAt) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  if (user.deactivatedAt) throw new HttpError('ACCOUNT_DEACTIVATED', 'This account has been deactivated.');

  await confirmPassword(input.userId, input.currentPassword, input.ip);
  validatePasswordStrength(input.newPassword);
  const passwordHash = await hashPassword(input.newPassword);

  return prisma.$transaction(async (tx) => {
    const updatedUser = await tx.user.update({
      where: { id: input.userId },
      data: {
        passwordHash,
        tokenVersion: { increment: 1 },
      },
      select: { tokenVersion: true },
    });

    const revokedResult = await tx.refreshSession.updateMany({
      where: {
        userId: input.userId,
        revokedAt: null,
        ...(input.currentSessionId ? { id: { not: input.currentSessionId } } : {}),
      },
      data: {
        revokedAt: new Date(),
        revokedReason: 'password_changed',
      },
    });

    if (actor) {
      await auditService.record(tx, actor, {
        entityType: 'User',
        entityId: input.userId,
        action: 'user.password_changed',
        fromState: null,
        toState: null,
        metadata: {
          sessionsRevoked: revokedResult.count,
        },
      });
    }

    return { tokenVersion: updatedUser.tokenVersion };
  });
}

/**
 * Re-issues the caller's session token pair after `changePassword` bumped
 * `User.tokenVersion` (issue #270). The bump invalidates every token minted
 * before it — the caller's own refresh cookie included — so "keep the caller
 * signed in" means minting one fresh pair for the session they called from.
 * The session id is unchanged, so `GET /auth/sessions` still shows a single
 * entry for this device. Kept out of `changePassword` on purpose: this is the
 * same same-session rotation `refresh` performs, and the credential path
 * should not hand back session material.
 */
export async function reissueCallerSession(userId: string, sessionId: string): Promise<AuthSession> {
  const user = await findUserById(userId);
  if (!user || user.deletedAt) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  return { user: toPublicUser(user), ...issueTokensForSession(user, sessionId), sessionId };
}

export async function isAccountDeleted(userId: string): Promise<boolean> {
  const user = await findUserById(userId);
  return Boolean(user?.deletedAt);
}

/** The address a deleted account is left with: unique (derived from the id),
 * stable across retries, and undeliverable (`.invalid` is reserved, RFC
 * 2606). It frees the original address for a new signup. */
export function tombstoneEmail(userId: string): string {
  return `deleted+${userId}@deleted.invalid`;
}

/** A real bcrypt hash of 32 random bytes nobody ever sees — so the deleted
 * account's login can never succeed, and the login path still pays a
 * normal bcrypt comparison. Computed outside the deletion transaction
 * (bcrypt is deliberately slow). */
export function createUnusablePasswordHash(): Promise<string> {
  return hashPassword(randomBytes(32).toString('base64url'));
}

/**
 * Anonymises the login identity, inside the caller's transaction: email to
 * its tombstone, phone cleared, password unusable, verification cleared,
 * `deletedAt` set; verification tokens and the old address's login-throttle
 * bucket deleted. Returns false (and changes nothing) if the account was
 * already deleted — repeat and concurrent deletions are no-ops.
 */
export async function anonymizeAccount(
  tx: Prisma.TransactionClient,
  userId: string,
  input: { unusablePasswordHash: string; deletedAt: Date },
): Promise<boolean> {
  const user = await findUserById(userId, tx);
  if (!user || user.deletedAt) return false;
  const anonymized = await anonymizeUser(tx, userId, {
    tombstoneEmail: tombstoneEmail(userId),
    unusablePasswordHash: input.unusablePasswordHash,
    deletedAt: input.deletedAt,
  });
  if (!anonymized) return false;
  await deleteVerificationTokensForUser(tx, userId);
  await deleteLoginAttemptBucket(tx, 'email', emailThrottleKey(user.email));
  return true;
}

/** Tombstone purge: removes an already-anonymised User row. */
export function purgeAnonymizedAccount(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  return deleteAnonymizedUser(tx, userId);
}
