// PRD SET-6: the amount recorded on Won leads can be renamed (Course fee, Premium, …) or
// switched off. Off: Won asks for no amount and the export has no amount column.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  dataOf,
  errorOf,
  inTenant,
  makeMember,
  makeTenant,
  type TestUser,
} from '../../test/fixtures.js';
import { startMemoryMongo, stopMemoryMongo } from '../../test/memoryMongo.js';
import { createTestApp } from '../../test/testApp.js';
import { Lead } from '../leads/lead.model.js';
import type { TenantDocument } from '../tenants/tenant.model.js';

const { app } = createTestApp();
let tenant: TenantDocument;
let admin: TestUser;
let agent: TestUser;
let phone = 0;

const patchSettings = (body: object, as = admin) =>
  request(app).patch('/api/v1/settings').set(as.headers).send(body);

async function contactedLead(): Promise<string> {
  const lead = await inTenant(tenant, () =>
    Lead.create({
      name: 'Deal lead',
      phoneE164: `+91980000${String(1000 + ++phone)}`,
      status: 'contacted',
      assignedTo: agent.user._id,
    }),
  );
  return lead.id;
}

const win = (id: string, body: object = {}) =>
  request(app)
    .post(`/api/v1/leads/${id}/status`)
    .set(agent.headers)
    .send({ status: 'won', ...body });

const exportHeader = async () => {
  const res = await request(app)
    .get('/api/v1/leads/export')
    .set(admin.headers)
    .buffer(true)
    .parse((r, done) => {
      let body = '';
      r.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      r.on('end', () => {
        done(null, body);
      });
    });
  return (res.body as string).replace(/^\uFEFF/u, '').split('\r\n')[0] ?? '';
};

beforeAll(async () => {
  await startMemoryMongo();
  tenant = await makeTenant('Deal Co');
  admin = await makeMember(tenant, 'admin@deal.example', 'admin');
  agent = await makeMember(tenant, 'agent@deal.example', 'agent');
}, 180_000);

afterAll(async () => {
  await stopMemoryMongo();
});

describe('deal value settings (SET-6)', () => {
  it('defaults to on, called "Deal value", and is shown to everyone on /users/me', async () => {
    const settings = await request(app).get('/api/v1/settings').set(admin.headers);
    expect(dataOf<{ dealValue: object }>(settings).dealValue).toEqual({
      enabled: true,
      label: 'Deal value',
    });
    const me = await request(app).get('/api/v1/users/me').set(agent.headers);
    expect(dataOf<{ tenant: { dealValue: object } }>(me).tenant.dealValue).toEqual({
      enabled: true,
      label: 'Deal value',
    });
  });

  it('renames the amount: the Won error and the export column use the new name', async () => {
    const res = await patchSettings({ dealValue: { label: 'Course fee' } });
    expect(res.status).toBe(200);
    const missing = await win(await contactedLead());
    expect(errorOf(missing).code).toBe('WON_VALUE_REQUIRED');
    expect((missing.body as { error: { message: string } }).error.message).toBe(
      'Enter the course fee',
    );
    expect(await exportHeader()).toContain('Course fee');
    expect(await exportHeader()).not.toContain('Won value');
  });

  it('switched off: Won needs no amount, stores none, and the export drops the column', async () => {
    await patchSettings({ dealValue: { enabled: false } });
    const id = await contactedLead();
    const res = await win(id, { wonValue: 50_000 });
    expect(res.status).toBe(200);
    expect(dataOf<{ wonValue: number | null }>(res).wonValue).toBeNull();
    expect((await win(await contactedLead())).status).toBe(200);
    const header = await exportHeader();
    expect(header).not.toContain('Course fee');
    expect(header.split(',')).toHaveLength(13);

    await patchSettings({ dealValue: { enabled: true } });
    expect((await win(await contactedLead())).status).toBe(400);
  });

  it('validates the label and is admin-only', async () => {
    expect((await patchSettings({ dealValue: { label: '' } })).status).toBe(400);
    expect((await patchSettings({ dealValue: { label: 'x'.repeat(41) } })).status).toBe(400);
    expect((await patchSettings({ dealValue: {} })).status).toBe(400);
    expect((await patchSettings({ dealValue: { label: 'Fee' } }, agent)).status).toBe(403);
  });
});
