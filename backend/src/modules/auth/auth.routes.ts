// /api/v1/auth: tenant-user authentication. Rate limited at 10 req/min per IP (app.ts).
import { type CookieOptions, type Request, type Response, Router } from 'express';
import { getAuth, requestMeta, requireAuth } from '../../middleware/auth.js';
import { tenantContext } from '../../middleware/tenantContext.js';
import { validate } from '../../middleware/validate.js';
import { logger } from '../../utils/logger.js';
import { type AuthConfig, REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH } from './auth.config.js';
import {
  type AcceptInviteBody,
  acceptInviteBody,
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

export function createAuthRouter(deps: { auth: AuthService; config: AuthConfig }): Router {
  const { auth, config } = deps;
  const router = Router();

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
    const { email, password } = req.body as LoginBody;
    const result = await auth.login(email, password, requestMeta(req));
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

  router.post('/refresh', async (req, res) => {
    try {
      const result = await auth.refresh(readRefreshCookie(req), requestMeta(req));
      setRefreshCookie(res, result.refreshToken);
      res.status(200).json({
        success: true,
        data: { accessToken: result.accessToken, tokenType: 'Bearer', expiresIn: result.expiresIn },
      });
    } catch (error) {
      clearRefreshCookie(res);
      throw error;
    }
  });

  router.post('/logout', async (req, res) => {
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

  // ── Signed-in routes ───────────────────────────────────────────────────
  const signedIn = [requireAuth(config.accessTokenSecret), tenantContext()];

  router.get('/sessions', ...signedIn, async (req, res) => {
    const sessions = await auth.listSessions(getAuth(req));
    res.status(200).json({ success: true, data: sessions });
  });

  router.delete('/sessions/:id', ...signedIn, validate({ params: idParams }), async (req, res) => {
    const { id } = req.params as IdParams;
    await auth.revokeSession(getAuth(req), id);
    res.status(200).json({ success: true, data: { id, revoked: true } });
  });

  return router;
}
