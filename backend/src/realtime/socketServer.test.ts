import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { withoutTenantScope } from '../db/tenantContext.js';
import { Session } from '../modules/auth/session.model.js';
import { hashPassword } from '../modules/auth/password.js';
import { signPlatformAccessToken } from '../modules/auth/tokens.js';
import { notifyUsers } from '../modules/notifications/notifications.service.js';
import { Tenant, type TenantDocument } from '../modules/tenants/tenant.model.js';
import { User } from '../modules/users/user.model.js';
import {
  inTenant,
  makeMember,
  makePlatformOwner,
  makeTenant,
  startSession,
  type TestUser,
  tokenFor,
} from '../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../test/memoryMongo.js';
import { ALLOWED_ORIGIN, createTestApp, TEST_AUTH_CONFIG, tokenFromMail } from '../test/testApp.js';
import { emitToTenant, emitToUser, setRealtimeServer } from './hub.js';
import { attachRealtime } from './socketServer.js';

let http: HttpServer;
const { app, mails } = createTestApp();
let url: string;
let io: ReturnType<typeof attachRealtime>;
let tenantA: TenantDocument;
let tenantB: TenantDocument;
let agentA: TestUser;
let adminA: TestUser;
let adminB: TestUser;
const open: Socket[] = [];

function client(token?: unknown): Socket {
  const socket = connect(url, {
    auth: token === undefined ? {} : { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  open.push(socket);
  return socket;
}

function connected(socket: Socket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('connect', () => {
      resolve();
    });
    socket.once('connect_error', reject);
  });
}

function refused(socket: Socket): Promise<{ message: string; data?: { code?: string } }> {
  return new Promise((resolve, reject) => {
    socket.once('connect', () => {
      reject(new Error('connected but should have been refused'));
    });
    socket.once('connect_error', (error) => {
      resolve(error);
    });
  });
}

/** Everything a socket receives, by event name. */
function record(socket: Socket) {
  const seen: { event: string; payload: unknown }[] = [];
  socket.onAny((event: string, payload: unknown) => {
    seen.push({ event, payload });
  });
  return seen;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

beforeAll(async () => {
  await startMemoryMongo();
  tenantA = await makeTenant('Live A');
  tenantB = await makeTenant('Live B');
  adminA = await makeMember(tenantA, 'admin@la.example', 'admin');
  agentA = await makeMember(tenantA, 'agent@la.example', 'agent');
  adminB = await makeMember(tenantB, 'admin@lb.example', 'admin');

  http = createServer(app);
  io = attachRealtime(http, {
    corsOrigins: [ALLOWED_ORIGIN],
    accessTokenSecret: TEST_AUTH_CONFIG.accessTokenSecret,
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${String((http.address() as AddressInfo).port)}`;
}, 180_000);

afterEach(() => {
  for (const socket of open.splice(0)) socket.disconnect();
});

afterAll(async () => {
  setRealtimeServer(null);
  await io.close();
  await stopMemoryMongo();
});

describe('connection auth', () => {
  it('refuses a connection without a token', async () => {
    const error = await refused(client());
    expect(error.data?.code).toBe('UNAUTHORIZED');
  });

  it('refuses a forged, platform or garbage token', async () => {
    const forged = adminA.token.slice(0, -4) + 'AAAA';
    expect((await refused(client(forged))).data?.code).toBe('TOKEN_INVALID');
    const platform = signPlatformAccessToken(
      { adminId: adminA.id, tokenVersion: 0 },
      TEST_AUTH_CONFIG.platformTokenSecret,
      900,
    );
    expect((await refused(client(platform))).data?.code).toBe('TOKEN_INVALID');
    expect((await refused(client({ not: 'a string' }))).data?.code).toBe('UNAUTHORIZED');
  });

  it('refuses a deactivated user and a suspended business', async () => {
    const gone = await makeMember(tenantA, 'gone@la.example', 'agent', 'deactivated');
    expect((await refused(client(gone.token))).data?.code).toBe('TOKEN_INVALID');

    await Tenant.updateOne({ _id: tenantB._id }, { $set: { status: 'suspended' } });
    try {
      expect((await refused(client(adminB.token))).data?.code).toBe('TOKEN_INVALID');
    } finally {
      await Tenant.updateOne({ _id: tenantB._id }, { $set: { status: 'active' } });
    }
  });

  it('accepts a valid tenant token', async () => {
    await connected(client(agentA.token));
  });
});

describe('rooms', () => {
  it('keeps each business and each person to their own events', async () => {
    const a = client(agentA.token);
    const admin = client(adminA.token);
    const b = client(adminB.token);
    await Promise.all([connected(a), connected(admin), connected(b)]);
    const [seenA, seenAdmin, seenB] = [record(a), record(admin), record(b)];

    // A client can't ask to join another room: the server ignores anything clients send.
    b.emit('join', `tenant:${tenantA.id}`);
    b.emit('subscribe', { room: `user:${agentA.id}` });
    await settle();

    await inTenant(tenantA, () => {
      emitToTenant('lead:updated', { leadIds: ['x'] });
    });
    emitToUser(agentA.id, 'lead:assigned', { leadId: 'y', name: 'Asha Rao' });
    await inTenant(tenantA, () =>
      notifyUsers([adminA.id], { type: 'lead_overdue', title: 'Overdue: Asha Rao' }),
    );
    await settle();

    expect(seenA.map((e) => e.event).sort()).toEqual(['lead:assigned', 'lead:updated']);
    expect(seenAdmin.map((e) => e.event).sort()).toEqual(['lead:updated', 'notification:new']);
    expect(seenAdmin.find((e) => e.event === 'notification:new')?.payload).toMatchObject({
      type: 'lead_overdue',
      title: 'Overdue: Asha Rao',
    });
    expect(seenB).toEqual([]);
  });

  it('a business-wide event needs a tenant context', async () => {
    const b = client(adminB.token);
    await connected(b);
    const seen = record(b);
    emitToTenant('lead:updated', { leadIds: [] }); // no context: goes nowhere
    await settle();
    expect(seen).toEqual([]);
  });

  it('closes the connection when the token expires', async () => {
    // Tokens are short-lived; the server closes the socket at expiry so a revoked user can't
    // keep listening. Here: a token that expires in one second.
    const short = tokenFor(agentA.user, agentA.sessionId, 1);
    const socket = client(short);
    await connected(socket);
    const reason = await new Promise<string>((resolve) => {
      socket.once('disconnect', resolve);
    });
    expect(reason).toBe('io server disconnect');
  });
});

// ── M1: sockets end with their session ────────────────────────────────────
describe('revocation closes live connections', () => {
  const PASSWORD = 'socket-revocation-password';
  let counter = 0;

  /** Resolves with the disconnect reason, or 'still connected' after `ms`. */
  function closedWithin(socket: Socket, ms = 1_000): Promise<string> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve('still connected');
      }, ms);
      socket.once('disconnect', (reason) => {
        clearTimeout(timer);
        resolve(reason);
      });
    });
  }

  async function agentWithPassword(tenant: TenantDocument = tenantA) {
    counter += 1;
    const email = `live-revoke${String(counter)}@la.example`;
    const member = await makeMember(tenant, email, 'agent');
    const passwordHash = await hashPassword(PASSWORD);
    await inTenant(tenant, () =>
      User.updateOne({ _id: member.user._id }, { $set: { passwordHash } }),
    );
    return { ...member, email };
  }

  async function signIn(email: string) {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    const raw: unknown = res.headers['set-cookie'];
    const cookie = (Array.isArray(raw) ? raw.map(String) : [])
      .find((c) => c.startsWith('scoop_rt='))
      ?.split(';')[0];
    return {
      token: (res.body as { data: { accessToken: string } }).data.accessToken,
      cookie: cookie ?? '',
    };
  }

  it('a revoked session can’t connect', async () => {
    const user = await agentWithPassword();
    const device = await signIn(user.email);
    await request(app).post('/api/v1/auth/logout').set('Cookie', device.cookie).expect(200);
    expect((await refused(client(device.token))).data?.code).toBe('TOKEN_EXPIRED');
    // Nor can a token naming another person's session.
    expect((await refused(client(tokenFor(user.user, adminB.sessionId)))).data?.code).toBe(
      'TOKEN_EXPIRED',
    );
  });

  it('logout closes only that session’s connections; the user’s other device stays', async () => {
    const user = await agentWithPassword();
    const [laptop, phone] = [await signIn(user.email), await signIn(user.email)];
    const [laptopSocket, phoneSocket] = [client(laptop.token), client(phone.token)];
    await Promise.all([connected(laptopSocket), connected(phoneSocket)]);
    const [laptopClosed, phoneClosed] = [closedWithin(laptopSocket), closedWithin(phoneSocket)];
    await request(app).post('/api/v1/auth/logout').set('Cookie', laptop.cookie).expect(200);
    expect(await laptopClosed).toBe('io server disconnect');
    expect(await phoneClosed).toBe('still connected');
    // And the logged-out device can't come back.
    expect((await refused(client(laptop.token))).data?.code).toBe('TOKEN_EXPIRED');
  });

  it('signing one device out closes only that device', async () => {
    const user = await agentWithPassword();
    const [a, b] = [await signIn(user.email), await signIn(user.email)];
    const [socketA, socketB] = [client(a.token), client(b.token)];
    await Promise.all([connected(socketA), connected(socketB)]);
    const [closedA, closedB] = [closedWithin(socketA), closedWithin(socketB)];
    const sidB = (
      JSON.parse(Buffer.from(b.token.split('.')[1] ?? '', 'base64url').toString()) as {
        sid: string;
      }
    ).sid;
    await request(app)
      .delete(`/api/v1/auth/sessions/${sidB}`)
      .set('Authorization', `Bearer ${a.token}`)
      .expect(200);
    expect(await closedB).toBe('io server disconnect');
    expect(await closedA).toBe('still connected');
  });

  it('password change closes the other devices, not the one it was changed on', async () => {
    const user = await agentWithPassword();
    const [current, other] = [await signIn(user.email), await signIn(user.email)];
    const [socketCurrent, socketOther] = [client(current.token), client(other.token)];
    await Promise.all([connected(socketCurrent), connected(socketOther)]);
    const [closedCurrent, closedOther] = [closedWithin(socketCurrent), closedWithin(socketOther)];
    await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${current.token}`)
      .send({ currentPassword: PASSWORD, newPassword: 'Socket-changed-pass-1' })
      .expect(200);
    expect(await closedOther).toBe('io server disconnect');
    expect(await closedCurrent).toBe('still connected');
  });

  it('deactivation closes every connection of that user, and nobody else’s', async () => {
    const user = await agentWithPassword();
    const [a, b] = [await signIn(user.email), await signIn(user.email)];
    const bystander = client(agentA.token);
    const [socketA, socketB] = [client(a.token), client(b.token)];
    await Promise.all([connected(socketA), connected(socketB), connected(bystander)]);
    const closed = [closedWithin(socketA), closedWithin(socketB), closedWithin(bystander)];
    await request(app)
      .post(`/api/v1/team/${user.id}/deactivate`)
      .set(adminA.headers)
      .send({ handover: 'redistribute' })
      .expect(200);
    expect(await Promise.all(closed)).toEqual([
      'io server disconnect',
      'io server disconnect',
      'still connected',
    ]);
    expect((await refused(client(a.token))).data?.code).toBe('TOKEN_INVALID');
  });

  it('password reset closes every connection of that user', async () => {
    const user = await agentWithPassword();
    const [a, b] = [await signIn(user.email), await signIn(user.email)];
    const [socketA, socketB] = [client(a.token), client(b.token)];
    await Promise.all([connected(socketA), connected(socketB)]);
    const closed = [closedWithin(socketA), closedWithin(socketB)];
    const before = mails.length;
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    await vi.waitFor(() => {
      expect(mails.length).toBe(before + 1);
    });
    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: tokenFromMail(mails.at(-1)), password: 'Socket-reset-pass-1' })
      .expect(200);
    expect(await Promise.all(closed)).toEqual(['io server disconnect', 'io server disconnect']);
  });

  it('refresh-token theft closes every connection of that user', async () => {
    const user = await agentWithPassword();
    const [victim, other] = [await signIn(user.email), await signIn(user.email)];
    const [socketVictim, socketOther] = [client(victim.token), client(other.token)];
    await Promise.all([connected(socketVictim), connected(socketOther)]);
    const closed = [closedWithin(socketVictim), closedWithin(socketOther)];
    await request(app).post('/api/v1/auth/refresh').set('Cookie', victim.cookie).expect(200);
    await withoutTenantScope('test: end the grace window', () =>
      Session.updateMany({ userId: user.user._id }, { $set: { graceTokens: [] } }),
    );
    await request(app).post('/api/v1/auth/refresh').set('Cookie', victim.cookie).expect(401);
    expect(await Promise.all(closed)).toEqual(['io server disconnect', 'io server disconnect']);
  });

  it('a role change closes every connection of that user', async () => {
    const user = await agentWithPassword();
    const socket = client((await signIn(user.email)).token);
    await connected(socket);
    const closed = closedWithin(socket);
    await request(app)
      .patch(`/api/v1/team/${user.id}`)
      .set(adminA.headers)
      .send({ role: 'admin' })
      .expect(200);
    expect(await closed).toBe('io server disconnect');
  });

  it('platform suspension closes every connection of that business only', async () => {
    const suspended = await makeTenant('Live Suspended');
    const member = await makeMember(suspended, 'agent@ls.example', 'agent');
    const second = tokenFor(member.user, await startSession(member.user));
    const [s1, s2, other] = [client(member.token), client(second), client(adminB.token)];
    await Promise.all([connected(s1), connected(s2), connected(other)]);
    const closed = [closedWithin(s1), closedWithin(s2), closedWithin(other)];
    const { token: owner } = await makePlatformOwner('owner@live.example');
    await request(app)
      .patch(`/api/v1/platform/tenants/${suspended.id}`)
      .set('Authorization', `Bearer ${owner}`)
      .send({ status: 'suspended' })
      .expect(200);
    expect(await Promise.all(closed)).toEqual([
      'io server disconnect',
      'io server disconnect',
      'still connected',
    ]);
    expect((await refused(client(member.token))).data?.code).toBe('TOKEN_INVALID');
  });
});

// ── M1: the session check itself ──────────────────────────────────────────
describe('session check on connect', () => {
  /** A stand-in for the session lookup's query chain. */
  function lookupResult(result: () => Promise<unknown>) {
    const query = { select: () => query, hint: () => query, lean: result };
    return query as never;
  }

  it('a revocation between the handshake check and joining the rooms still closes the socket', async () => {
    // Deterministic: the session is revoked first, but the handshake's lookup is made to answer
    // "live" (as if the revocation landed just after it). Only the recheck after joining sees
    // the truth, and must close the socket.
    const sessionId = await startSession(agentA.user);
    const token = tokenFor(agentA.user, sessionId);
    await inTenant(tenantA, () => Session.deleteOne({ _id: sessionId }));
    const spy = vi
      .spyOn(Session, 'findOne')
      .mockImplementationOnce(() => lookupResult(() => Promise.resolve({ _id: sessionId })));
    try {
      const socket = client(token);
      const closed = new Promise<string>((resolve) => {
        socket.once('disconnect', resolve);
      });
      await connected(socket);
      expect(await closed).toBe('io server disconnect');
      expect(spy).toHaveBeenCalledTimes(2); // the handshake check, then the recheck
    } finally {
      spy.mockRestore();
    }
  });

  it('a live session stays connected after the recheck', async () => {
    const socket = client(agentA.token);
    await connected(socket);
    const reason = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => {
        resolve('still connected');
      }, 500);
      socket.once('disconnect', (r) => {
        clearTimeout(timer);
        resolve(r);
      });
    });
    expect(reason).toBe('still connected');
  });

  it('fails closed: a database error during the handshake lookup refuses with SERVER_ERROR', async () => {
    const spy = vi
      .spyOn(Session, 'findOne')
      .mockImplementationOnce(() =>
        lookupResult(() => Promise.reject(new Error('connection to the database lost'))),
      );
    try {
      expect((await refused(client(agentA.token))).data?.code).toBe('SERVER_ERROR');
    } finally {
      spy.mockRestore();
    }
  });

  it('fails closed: a database error during the recheck closes the socket', async () => {
    const real = Session.findOne.bind(Session);
    const spy = vi
      .spyOn(Session, 'findOne')
      .mockImplementationOnce(((...args: Parameters<typeof Session.findOne>) =>
        real(...args)) as never) // the handshake check: real
      .mockImplementationOnce(() =>
        lookupResult(() => Promise.reject(new Error('connection to the database lost'))),
      );
    try {
      const socket = client(agentA.token);
      const closed = new Promise<string>((resolve) => {
        socket.once('disconnect', resolve);
      });
      await connected(socket);
      expect(await closed).toBe('io server disconnect');
    } finally {
      spy.mockRestore();
    }
  });
});
