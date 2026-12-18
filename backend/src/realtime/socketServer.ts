// Socket.io server. Every connection must present a valid TENANT access token (handshake
// auth.token); the business must be active and the user active, exactly as tenantContext checks
// for HTTP. Rooms come from the verified token only, never from anything the client sends,
// and clients cannot join or emit anything: the channel is server → browser.
import type { Server as HttpServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { runWithTenant } from '../db/tenantContext.js';
import { verifyTenantAccessToken } from '../modules/auth/tokens.js';
import { Tenant } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { type ServerEvents, setRealtimeServer, tenantRoom, userRoom } from './hub.js';

export interface RealtimeOptions {
  corsOrigins: readonly string[];
  accessTokenSecret: string;
}

interface SocketData {
  userId: string;
  tenantId: string;
}

/** Why a connection was refused; the client sees only the code. */
function refuse(code: string): Error & { data: { code: string } } {
  return Object.assign(new Error(code), { data: { code } });
}

export function attachRealtime(httpServer: HttpServer, options: RealtimeOptions) {
  const io = new Server<Record<string, never>, ServerEvents, Record<string, never>, SocketData>(
    httpServer,
    {
      cors: { origin: [...options.corsOrigins], credentials: true },
      // Small frames only: the server sends ids and counts.
      maxHttpBufferSize: 10_000,
      serveClient: false,
    },
  );

  io.use((socket, next) => {
    void (async () => {
      const token: unknown = (socket.handshake.auth as Record<string, unknown>).token;
      if (typeof token !== 'string' || token.length === 0) {
        next(refuse('UNAUTHORIZED'));
        return;
      }
      let claims;
      try {
        claims = verifyTenantAccessToken(token, options.accessTokenSecret);
      } catch (error) {
        next(refuse(error instanceof AppError ? error.code : 'TOKEN_INVALID'));
        return;
      }
      const tenant = await Tenant.findById(claims.tenantId).select('status').lean();
      if (tenant?.status !== 'active') {
        next(refuse('TOKEN_INVALID'));
        return;
      }
      const user = await runWithTenant(
        { tenantId: claims.tenantId, userId: claims.sub, role: claims.role },
        () => User.findById(claims.sub).select('status mustChangePassword').lean(),
      );
      // A temporary password (TEAM-6) gets no live updates until it is changed.
      if (user?.status !== 'active' || user.mustChangePassword) {
        next(refuse('TOKEN_INVALID'));
        return;
      }

      socket.data = { userId: claims.sub, tenantId: claims.tenantId };
      // The token lasts minutes; close the socket when it expires. The client reconnects with
      // its refreshed token, so a revoked session can't keep listening.
      const exp = (jwt.decode(token) as { exp?: number } | null)?.exp;
      if (exp !== undefined) {
        const timer = setTimeout(
          () => socket.disconnect(true),
          Math.max(0, exp * 1000 - Date.now()),
        );
        timer.unref();
        socket.on('disconnect', () => {
          clearTimeout(timer);
        });
      }
      next();
    })().catch((error: unknown) => {
      logger.error('Socket auth failed', {
        errorName: error instanceof Error ? error.name : typeof error,
      });
      next(refuse('SERVER_ERROR'));
    });
  });

  io.on('connection', (socket) => {
    void socket.join([tenantRoom(socket.data.tenantId), userRoom(socket.data.userId)]);
  });

  setRealtimeServer(io);
  return io;
}
