import { Router, Request, Response } from 'express';
import { ActivationManager } from '../services/ActivationManager';
import { dbService } from '../services/DatabaseService';
import {
  extractRequestTokens,
  resolveAuthenticatedUser,
  verifyFirebaseIdToken,
} from '../utils/authVerifier';
import { workspaceManager } from '../services/UserWorkspaceManager';
import {
  CROSS_USER_FORBIDDEN_MESSAGE,
  userSsdConnectionService,
} from '../services/UserSsdConnectionService';

export async function handleSubscriptionStatus(req: Request, res: Response): Promise<void> {
  try {
    const { sessionToken, deviceToken, firebaseIdToken } = extractRequestTokens(req);
    const ip =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.ip ||
      '127.0.0.1';
    const userAgent = req.headers['user-agent'] || '';
    const deviceFingerprint =
      (typeof req.headers['x-device-fingerprint'] === 'string' && req.headers['x-device-fingerprint']) ||
      (typeof req.query.deviceFingerprint === 'string' && req.query.deviceFingerprint) ||
      undefined;

    const manager = ActivationManager.getInstance();

    if (firebaseIdToken) {
      const verified = await verifyFirebaseIdToken(firebaseIdToken);
      if (verified.rateLimited) {
        res.setHeader('Retry-After', String(verified.retryAfterSec || 15));
        res.status(429).json({
          success: false,
          errorCode: 'RATE_LIMITED',
          retryAfterSeconds: verified.retryAfterSec || 15,
          error: 'Rate exceeded. يرجى الانتظار بضع ثوانٍ.',
        });
        return;
      }
      if (verified.ok && verified.user) {
        const subStatus = await manager.getSubscriptionStatus({
          uid: verified.user.uid,
          email: verified.user.email,
          displayName: verified.user.displayName,
          photoURL: verified.user.photoURL,
          sessionToken,
          deviceToken,
          deviceFingerprint,
          ipAddress: ip,
          userAgent,
          firebaseIdToken,
        });
        res.json(subStatus);
        return;
      }
    }

    if (sessionToken) {
      const check = await manager.validateUserSession(sessionToken, deviceToken);
      if (check.valid && check.user) {
        const isUnlimited = Boolean(
          check.activation &&
            (check.activation.id === 'code_master_sbaa0000' || check.activation.code === 'SBAA0000')
        );
        res.json({
          success: true,
          authenticated: true,
          hasActiveSubscription: true,
          hasActiveLicense: true,
          state: 'ACTIVE',
          user: check.user,
          activation: check.activation || null,
          activatedAt: check.activation?.activatedAt || null,
          expiresAt: isUnlimited ? null : (check.expiresAt || check.activation?.expiresAt || null),
          isUnlimited,
          sessionToken,
          deviceToken: check.device?.deviceToken || deviceToken || null,
          serverTime: check.serverTime || new Date().toISOString(),
        });
        return;
      }
      res.json({
        success: true,
        authenticated: false,
        hasActiveSubscription: false,
        hasActiveLicense: false,
        state: check.state || 'NEEDS_ACTIVATION',
        error: check.error,
        serverTime: check.serverTime || new Date().toISOString(),
      });
      return;
    }

    res.status(401).json({
      success: false,
      authenticated: false,
      hasActiveSubscription: false,
      hasActiveLicense: false,
      state: 'UNAUTHENTICATED',
      error: 'يرجى تسجيل الدخول بحساب Google أولاً.',
    });
  } catch (err: any) {
    console.error('[AUTH API] Subscription status error:', err);
    res.status(500).json({
      success: false,
      error: err?.message || 'Internal subscription check error',
    });
  }
}

export function createActivationRouter(): Router {
  const router = Router();
  const activationManager = ActivationManager.getInstance();

  router.get('/subscription/status', handleSubscriptionStatus);

  // POST /api/auth/google-session - Step 1: Verify Google account & check existing license
  router.post('/google-session', async (req: Request, res: Response) => {
    try {
      const { idToken: bodyToken, deviceFingerprint, sessionToken, deviceToken } = req.body || {};
      const idToken =
        (typeof bodyToken === 'string' && bodyToken.trim()) ||
        (req.headers['x-firebase-id-token'] as string) ||
        undefined;
      const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '127.0.0.1';
      const userAgent = req.headers['user-agent'] || '';

      const verified = await verifyFirebaseIdToken(idToken);
      if (verified.rateLimited) {
        res.setHeader('Retry-After', String(verified.retryAfterSec || 15));
        return res.status(429).json({
          success: false,
          hasActiveLicense: false,
          errorCode: 'RATE_LIMITED',
          retryAfterSeconds: verified.retryAfterSec || 15,
          error: 'Rate exceeded.',
        });
      }
      if (!verified.ok || !verified.user) {
        return res.status(401).json({
          success: false,
          hasActiveLicense: false,
          state: 'UNAUTHENTICATED',
          errorCode: 'AUTH_ERROR',
          error: verified.error || 'يرجى تسجيل الدخول بحساب Google أولاً.',
        });
      }

      const result = await activationManager.syncGoogleUserAndCheckLicense({
        uid: verified.user.uid,
        email: verified.user.email,
        displayName: verified.user.displayName,
        photoURL: verified.user.photoURL,
        deviceFingerprint,
        sessionToken,
        deviceToken,
        ipAddress: ip,
        userAgent,
        firebaseIdToken: idToken,
      });

      res.json(result);
    } catch (err: any) {
      console.error('[AUTH API] Google session sync error:', err);
      res.status(500).json({
        success: false,
        errorCode: 'SERVER_ERROR',
        error: err.message || 'Internal authentication error',
      });
    }
  });

  // POST /api/auth/activate - Step 2: Activate a license code for a verified Google user
  router.post('/activate', async (req: Request, res: Response) => {
    try {
      const { code, rawCode, idToken: bodyToken, deviceFingerprint } = req.body || {};
      const idToken =
        (typeof bodyToken === 'string' && bodyToken.trim()) ||
        (req.headers['x-firebase-id-token'] as string) ||
        undefined;
      const targetCode = code || rawCode;
      const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '127.0.0.1';
      const userAgent = req.headers['user-agent'] || '';

      const verified = await verifyFirebaseIdToken(idToken);
      if (verified.rateLimited) {
        res.setHeader('Retry-After', String(verified.retryAfterSec || 15));
        return res.status(429).json({
          success: false,
          errorCode: 'RATE_LIMITED',
          retryAfterSeconds: verified.retryAfterSec || 15,
          error: 'Rate exceeded.',
        });
      }
      if (!verified.ok || !verified.user) {
        return res.status(401).json({
          success: false,
          error: verified.error || 'يرجى تسجيل الدخول بحساب Google أولاً قبل إدخال كود التفعيل.',
          errorCode: 'AUTH_ERROR',
        });
      }

      const result = await activationManager.activateCode({
        userId: verified.user.uid,
        userEmail: verified.user.email,
        displayName: verified.user.displayName,
        photoURL: verified.user.photoURL,
        rawCode: targetCode,
        deviceFingerprint,
        userAgent,
        ipAddress: ip,
        firebaseIdToken: idToken,
      });

      if (!result.success) {
        if (result.errorCode === 'RATE_LIMITED') {
          const retrySec = result.retryAfterSeconds || 60;
          res.setHeader('Retry-After', String(retrySec));
          return res.status(429).json(result);
        }
        if (result.errorCode === 'AUTH_ERROR') {
          return res.status(401).json(result);
        }
        if (result.errorCode === 'CODE_NOT_FOUND') {
          return res.status(404).json(result);
        }
        if (result.errorCode === 'CODE_ALREADY_USED') {
          return res.status(409).json(result);
        }
        if (result.errorCode === 'DATABASE_ERROR' || result.errorCode === 'SERVER_ERROR') {
          return res.status(500).json(result);
        }
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (err: any) {
      console.error('[AUTH API] Activation error:', err);
      res.status(500).json({
        success: false,
        errorCode: 'SERVER_ERROR',
        error: err.message || 'Internal activation error',
      });
    }
  });

  // POST /api/auth/verify
  router.post('/verify', async (req: Request, res: Response) => {
    try {
      const { sessionToken, deviceToken, userId, idToken } = req.body || {};
      const token = sessionToken || req.headers['x-session-token'] || req.cookies?.sabaa_session;
      const firebaseIdToken =
        (typeof idToken === 'string' && idToken) ||
        (req.headers['x-firebase-id-token'] as string) ||
        undefined;

      if (!token) {
        return res.status(401).json({
          valid: false,
          state: 'NEEDS_ACTIVATION',
          errorCode: 'AUTH_ERROR',
          error: 'No session token provided',
        });
      }

      const result = await activationManager.validateUserSession(
        token as string,
        deviceToken,
        userId,
        firebaseIdToken
      );
      res.json(result);
    } catch (err: any) {
      console.error('[AUTH API] Verify error:', err);
      res.status(500).json({
        valid: false,
        errorCode: 'SERVER_ERROR',
        error: err.message || 'Internal verification error',
      });
    }
  });

  // POST /api/auth/logout
  router.post('/logout', async (req: Request, res: Response) => {
    try {
      const { sessionToken, idToken } = req.body || {};
      const token = sessionToken || req.headers['x-session-token'];
      const firebaseIdToken =
        (typeof idToken === 'string' && idToken) ||
        (req.headers['x-firebase-id-token'] as string) ||
        undefined;
      if (token) {
        const session = await dbService.getSession(token as string, firebaseIdToken);
        if (session) {
          session.status = 'REVOKED';
          await dbService.saveSession(session, firebaseIdToken);
          workspaceManager.disconnectUserWorkspace(session.userId);
        }
      }
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // GET, POST & DELETE /api/auth/credentials - Strictly scoped by server-verified userId, encrypted at rest
  router.get('/credentials', async (req: Request, res: Response) => {
    try {
      const auth = await resolveAuthenticatedUser(req);
      if (!auth.authenticated || !auth.uid) {
        return res.status(auth.statusCode || 401).json({
          success: false,
          error: auth.error || 'Authenticated user session required',
          errorCode: auth.errorCode || 'AUTHENTICATION_REQUIRED',
        });
      }

      const requestedTarget =
        (req.query.userId as string) ||
        (req.query.user_id as string) ||
        (req.headers['x-target-user-id'] as string);
      if (requestedTarget && String(requestedTarget).trim() !== auth.uid) {
        return res.status(403).json({
          success: false,
          error: CROSS_USER_FORBIDDEN_MESSAGE,
          errorCode: 'FORBIDDEN_CROSS_USER_ACCESS',
        });
      }

      const conn = await userSsdConnectionService.getUserConnection(auth.uid, auth.firebaseIdToken);
      const creds = await dbService.getPublicCredentials(auth.uid);
      res.json({ success: true, credentials: creds, connection: conn });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ success: false, error: err.message });
    }
  });

  router.post('/credentials', async (req: Request, res: Response) => {
    try {
      const auth = await resolveAuthenticatedUser(req);
      if (!auth.authenticated || !auth.uid) {
        return res.status(auth.statusCode || 401).json({
          success: false,
          error: auth.error || 'Authenticated user session required',
          errorCode: auth.errorCode || 'AUTHENTICATION_REQUIRED',
        });
      }

      const uid = auth.uid;
      const requestedTarget =
        req.body?.userId ||
        req.body?.user_id ||
        req.body?.targetUserId ||
        req.query?.userId ||
        req.headers['x-target-user-id'];
      if (requestedTarget && String(requestedTarget).trim() !== uid) {
        return res.status(403).json({
          success: false,
          error: CROSS_USER_FORBIDDEN_MESSAGE,
          errorCode: 'FORBIDDEN_CROSS_USER_ACCESS',
        });
      }

      const { session, sessionToken: bodySessionToken, accountUid, endpoint, timeoutMs } = req.body || {};
      const rawToken =
        typeof bodySessionToken === 'string'
          ? bodySessionToken.trim()
          : typeof session === 'string'
          ? session.trim()
          : '';

      if (!rawToken) {
        return res.status(400).json({
          success: false,
          error: 'يرجى ربط حساب SSD الخاص بك أولًا',
          errorCode: 'SSD_NOT_LINKED',
        });
      }

      const wsRes = await userSsdConnectionService.connectUserSsd({
        userId: uid,
        userEmail: auth.email,
        sessionToken: rawToken,
        endpoint: typeof endpoint === 'string' ? endpoint : undefined,
        uid: typeof accountUid === 'string' || typeof accountUid === 'number' ? accountUid : undefined,
        timeoutMs: timeoutMs ? Number(timeoutMs) : undefined,
        firebaseIdToken: auth.firebaseIdToken,
      });

      const pub = await dbService.getPublicCredentials(uid);
      if (!wsRes.success) {
        return res.status(400).json({
          success: false,
          error: wsRes.error,
          errorCode: wsRes.errorCode,
          credentials: pub,
          connection: wsRes.connection,
          diagnostics: wsRes.diagnostics,
        });
      }

      return res.json({
        success: true,
        credentials: pub,
        connection: wsRes.connection,
        diagnostics: wsRes.diagnostics,
        balance: wsRes.balance,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ success: false, error: err.message });
    }
  });

  router.delete('/credentials', async (req: Request, res: Response) => {
    try {
      const auth = await resolveAuthenticatedUser(req);
      if (!auth.authenticated || !auth.uid) {
        return res.status(auth.statusCode || 401).json({
          success: false,
          error: auth.error || 'Authenticated user session required',
          errorCode: auth.errorCode || 'AUTHENTICATION_REQUIRED',
        });
      }
      const requestedTarget =
        (req.query.userId as string) ||
        (req.body?.userId as string) ||
        (req.headers['x-target-user-id'] as string);
      if (requestedTarget && String(requestedTarget).trim() !== auth.uid) {
        return res.status(403).json({
          success: false,
          error: CROSS_USER_FORBIDDEN_MESSAGE,
          errorCode: 'FORBIDDEN_CROSS_USER_ACCESS',
        });
      }
      await userSsdConnectionService.disconnectUserSsd(auth.uid, {
        deleteRecord: true,
        firebaseIdToken: auth.firebaseIdToken,
      });
      res.json({ success: true });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ success: false, error: err.message });
    }
  });

  return router;
}
