// /api/v1/auth: tenant-user authentication. Rate limited at 10 req/min per IP (app.ts).
import { type CookieOptions, type Request, type Response, Router } from 'express';
import { getAuth, requestMeta, requireAuth } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { type AuthConfig, REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH } from './auth.config.js';
import {
  type AcceptInviteBody,
  acceptInviteBody,
  type ChangePasswordBody,
  changePasswordBody,
  type ResendVerificationBody,
  resendVerificationBody,
  type SignupBody,
  signupBody,
  type VerifyEmailBody,
  verifyEmailBody,
  type ForgotPasswordBody,
  forgotPasswordBody,
  type InvitePreviewBody,
  invitePreviewBody,
  type IdParams,
  idParams,
  type LoginBody,
  loginBody,
  type ResetPasswordBody,
  resetPasswordBody,
} from './auth.schemas.js';
import type { AuthService } from './auth.service.js';
import type { SignupService } from './signup.service.js';
import {
  allowedOriginOnly,
  refreshRateLimiter,
  resolveRefreshSession,
  type SessionLimits,
  sessionTrafficIpLimiter,
  signedInPasswordLimiter,
  signupRateLimiter,
} from '../../middleware/security.js';
import { getSignupMode } from '../platform/platformSettings.model.js';
import { INDUSTRIES, INDUSTRY_PRESETS } from '../tenants/industries.js';
import { DEMO_REFUSALS, demoBlocked } from '../demo/demoPolicy.js';

const FORGOT_PASSWORD_MESSAGE =
  'If an account exists for that email, we have sent a link to reset the password.';

function cookieOptions(config: AuthConfig): CookieOptions {
  return {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  };
}

function readRefreshCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[REFRESH_COOKIE_NAME];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

const SIGNUP_MESSAGE =
  'Check your email: we sent a link to confirm your address. It expires in 24 hours.';
const RESEND_MESSAGE =
  'If that email is waiting to be confirmed, we have sent a new link. It expires in 24 hours.';

export function createAuthRouter(deps: {
  auth: AuthService;
  signup: SignupService;
  config: AuthConfig;
  /** The SPA origins: the only browser origins refresh and logout accept. */
  corsOrigins: readonly string[];
  signupsPerHour?: number | undefined;
  /** Refresh and logout limits (the strict credential limit in app.ts skips them). */
  sessionLimits?: SessionLimits | undefined;
  /** change-password checks per minute per signed-in user. */
  passwordChecksPerMinute?: number | undefined;
}): Router {
  const { auth, signup, config } = deps;
  const router = Router();
  const signupLimit = signupRateLimiter(deps.signupsPerHour);
  // Session upkeep: a per-IP ceiling first (no database work), then refresh is counted per
  // live session, or per IP with the strict budget when the cookie matches none.
  const sessionIpLimit = sessionTrafficIpLimiter(deps.sessionLimits);
  // Cookie routes accept only the SPA's origins. The global CORS check already refuses other
  // origins before any of this runs; this keeps refresh and logout safe even if that changes,
  // and runs before any database work.
  const spaOriginOnly = allowedOriginOnly(deps.corsOrigins);
  const refreshLimit = [
    sessionIpLimit,
    spaOriginOnly,
    resolveRefreshSession((req) => auth.liveSessionIdForRefresh(readRefreshCookie(req))),
    refreshRateLimiter(deps.sessionLimits),
  ];

  const setRefreshCookie = (res: Response, token: string) => {
    res.cookie(REFRESH_COOKIE_NAME, token, {
      ...cookieOptions(config),
      maxAge: config.refreshTokenTtlMs,
    });
  };
  const clearRefreshCookie = (res: Response) => {
    res.clearCookie(REFRESH_COOKIE_NAME, cookieOptions(config));
  };

  router.post('/login', validate({ body: loginBody }), async (req, res) => {
    const { identifier, password } = req.body as LoginBody;
    const result = await auth.login(identifier, password, requestMeta(req));
    setRefreshCookie(res, result.refreshToken);
    res.status(200).json({
      success: true,
      data: {
        accessToken: result.accessToken,
        tokenType: 'Bearer',
        expiresIn: result.expiresIn,
        user: result.user,
      },
    });
  });

  router.post('/refresh', ...refreshLimit, async (req, res) => {
    try {
      const result = await auth.refresh(readRefreshCookie(req), requestMeta(req));
      setRefreshCookie(res, result.refreshToken);
      res.status(200).json({
        success: true,
        data: { accessToken: result.accessToken, tokenType: 'Bearer', expiresIn: result.expiresIn },
      });
    } catch (error) {
      // Only a refusal ends the session. After a database problem the cookie is still good, and
      // deleting it would sign the user out for nothing.
      if (error instanceof AppError && error.statusCode < 500) clearRefreshCookie(res);
      throw error;
    }
  });

  router.post('/logout', sessionIpLimit, spaOriginOnly, async (req, res) => {
    await auth.logout(readRefreshCookie(req));
    clearRefreshCookie(res);
    res.status(200).json({ success: true, data: { loggedOut: true } });
  });

  // POST (not GET) so the token stays out of URLs and access logs.
  router.post('/invite-preview', validate({ body: invitePreviewBody }), async (req, res) => {
    const { token } = req.body as InvitePreviewBody;
    res.status(200).json({ success: true, data: await auth.previewInvite(token) });
  });

  router.post('/accept-invite', validate({ body: acceptInviteBody }), async (req, res) => {
    const { token, name, password } = req.body as AcceptInviteBody;
    await auth.acceptInvite(token, name, password);
    res.status(200).json({
      success: true,
      data: { message: 'Invite accepted. You can now log in.' },
    });
  });

  router.post('/forgot-password', validate({ body: forgotPasswordBody }), (req, res) => {
    const { email } = req.body as ForgotPasswordBody;
    // Not awaited: the response must not depend on (or take longer for) an existing account.
    auth.requestPasswordReset(email).catch((error: unknown) => {
      logger.error('Password reset request failed', {
        requestId: req.id,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    });
    res.status(200).json({ success: true, data: { message: FORGOT_PASSWORD_MESSAGE } });
  });

  router.post('/reset-password', validate({ body: resetPasswordBody }), async (req, res) => {
    const { token, password } = req.body as ResetPasswordBody;
    await auth.resetPassword(token, password);
    res.status(200).json({
      success: true,
      data: { message: 'Password updated. Please log in with your new password.' },
    });
  });

  // ── Business signup (AUTH-10) ──────────────────────────────────────────
  // What the signup page needs before the form: whether signups are open, and the industries.
  router.get('/signup-options', async (_req, res) => {
    const mode = await getSignupMode();
    res.status(200).json({
      success: true,
      data: {
        open: mode !== 'closed',
        needsApproval: mode === 'approval',
        industries: INDUSTRIES.map((value) => ({
          value,
          label: INDUSTRY_PRESETS[value].label,
          dealValueLabel: INDUSTRY_PRESETS[value].dealValueLabel,
        })),
      },
    });
  });

  router.post('/signup', signupLimit, validate({ body: signupBody }), async (req, res) => {
    await signup.signup(req.body as SignupBody);
    res.status(202).json({ success: true, data: { message: SIGNUP_MESSAGE } });
  });

  router.post('/verify-email', validate({ body: verifyEmailBody }), async (req, res) => {
    const { token } = req.body as VerifyEmailBody;
    res.status(200).json({ success: true, data: await signup.verifyEmail(token) });
  });

  router.post(
    '/resend-verification',
    signupLimit,
    validate({ body: resendVerificationBody }),
    (req, res) => {
      const { email } = req.body as ResendVerificationBody;
      // Not awaited: the response must not depend on (or take longer for) a real signup.
      signup.resendVerification(email).catch((error: unknown) => {
        logger.error('Resend verification failed', {
          requestId: req.id,
          errorName: error instanceof Error ? error.name : 'UnknownError',
        });
      });
      res.status(200).json({ success: true, data: { message: RESEND_MESSAGE } });
    },
  );

  // ── Signed-in routes ───────────────────────────────────────────────────
  const signedIn = [requireAuth(config.accessTokenSecret), tenantContext()];

  // TEAM-6: also the one thing a member with a temporary password can do (tenantContext).
  router.post(
    '/change-password',
    ...signedIn,
    demoBlocked(DEMO_REFUSALS.password),
    signedInPasswordLimiter(deps.passwordChecksPerMinute),
    validate({ body: changePasswordBody }),
    async (req, res) => {
      const { currentPassword, newPassword } = req.body as ChangePasswordBody;
      await auth.changePassword(getAuth(req), currentPassword, newPassword, requestMeta(req).ip);
      res.status(200).json({ success: true, data: { message: 'Password changed' } });
    },
  );

  // Demo accounts are shared: listing or ending "your" sign-ins would show or end other
  // visitors' (with their addresses and browsers), so the demo can't use these (C8).
  router.get('/sessions', ...signedIn, demoBlocked(DEMO_REFUSALS.sessions), async (req, res) => {
    const sessions = await auth.listSessions(getAuth(req));
    res.status(200).json({ success: true, data: sessions });
  });

  router.delete(
    '/sessions/:id',
    ...signedIn,
    demoBlocked(DEMO_REFUSALS.sessions),
    validate({ params: idParams }),
    async (req, res) => {
      const { id } = req.params as IdParams;
      await auth.revokeSession(getAuth(req), id);
      res.status(200).json({ success: true, data: { id, revoked: true } });
    },
  );

  return router;
}
