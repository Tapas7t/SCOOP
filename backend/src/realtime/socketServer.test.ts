import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { signPlatformAccessToken, signTenantAccessToken } from '../modules/auth/tokens.js';
import { notifyUsers } from '../modules/notifications/notifications.service.js';
import { Tenant, type TenantDocument } from '../modules/tenants/tenant.model.js';
import { inTenant, makeMember, makeTenant, type TestUser } from '../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../test/memoryMongo.js';
import { ALLOWED_ORIGIN, createTestApp, TEST_AUTH_CONFIG } from '../test/testApp.js';
import { emitToTenant, emitToUser, setRealtimeServer } from './hub.js';
import { attachRealtime } from './socketServer.js';

let http: HttpServer;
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

  http = createServer(createTestApp().app);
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
    const platform = signPlatformAccessToken(adminA.id, TEST_AUTH_CONFIG.platformTokenSecret, 900);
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
    const short = signTenantAccessToken(
      {
        sub: agentA.id,
        tenantId: tenantA.id,
        role: 'agent',
        sid: '0123456789abcdef01234567',
      },
      TEST_AUTH_CONFIG.accessTokenSecret,
      1,
    );
    const socket = client(short);
    await connected(socket);
    const reason = await new Promise<string>((resolve) => {
      socket.once('disconnect', resolve);
    });
    expect(reason).toBe('io server disconnect');
  });
});
