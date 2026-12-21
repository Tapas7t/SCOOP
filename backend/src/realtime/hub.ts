// Live updates (PRD Phase 2). Services and jobs call these helpers; they are no-ops until
// server.ts attaches the Socket.io server, so tests and scripts run without one.
// Rooms: tenant:<id> (everyone in a business) and user:<id> (one person), joined from the
// verified token only (socketServer.ts). Payloads carry ids and counts, never phone numbers
// or emails; a lead's name goes only to that lead's own agent.
import type { Server } from 'socket.io';
import { getTenantContext } from '../db/tenantContext.js';

export interface ServerEvents {
  'lead:assigned': (payload: { leadId: string; name: string }) => void;
  'lead:updated': (payload: { leadIds: string[] }) => void;
  'followup:due': (payload: { followUpId: string; leadId: string; title: string }) => void;
  'notification:new': (payload: {
    id: string;
    type: string;
    title: string;
    body: string | null;
    leadId: string | null;
    importId: string | null;
    createdAt: Date;
  }) => void;
  'import:progress': (payload: {
    importId: string;
    status: string;
    processed: number;
    total: number;
  }) => void;
}

type EventName = keyof ServerEvents;
type Payload<E extends EventName> = Parameters<ServerEvents[E]>[0];

let io: Server<Record<string, never>, ServerEvents> | null = null;

export function setRealtimeServer(server: Server<Record<string, never>, ServerEvents> | null) {
  io = server;
}

export const tenantRoom = (tenantId: string) => `tenant:${tenantId}`;
export const userRoom = (userId: string) => `user:${userId}`;
/** One sign-in session (one browser or device), from the token's sid. */
export const sessionRoom = (sessionId: string) => `session:${sessionId}`;

function currentTenantId(): string | null {
  return getTenantContext()?.tenantId ?? null;
}

/** To one person (their user room is unique to them, so no tenant check is needed). */
export function emitToUser<E extends EventName>(userId: string, event: E, payload: Payload<E>) {
  if (!io) return;
  // Socket.io's emit typing can't follow the generic event name; the signature above does.
  (io.to(userRoom(userId)).emit as (e: E, p: Payload<E>) => boolean)(event, payload);
}

/** To everyone signed in to the current business (from the tenant context). */
export function emitToTenant<E extends EventName>(
  event: E,
  payload: Payload<E>,
  tenantId: string | null = currentTenantId(),
) {
  if (!io || tenantId === null) return;
  (io.to(tenantRoom(tenantId)).emit as (e: E, p: Payload<E>) => boolean)(event, payload);
}

/** Leads changed: every screen of the business refetches the lists it shows. */
export function leadsChanged(leadIds: unknown[]) {
  if (leadIds.length === 0) return;
  // Big batches (imports, bulk assign) send no ids: "something changed" is enough.
  const ids = leadIds.length > 200 ? [] : leadIds.map(String);
  emitToTenant('lead:updated', { leadIds: ids });
}

/** Ends every live connection of a business (deleted). */
export function disconnectTenant(tenantId: string) {
  if (!io) return;
  io.in(tenantRoom(tenantId)).disconnectSockets(true);
}

/**
 * Ends a person's live connections at once (deactivated, password reset, role change, token
 * theft). With `exceptSession`, that sign-in keeps its connection (password change keeps the
 * device it was made on).
 */
export function disconnectUser(userId: string, exceptSession?: string) {
  if (!io) return;
  const target = io.in(userRoom(userId));
  (exceptSession === undefined
    ? target
    : target.except(sessionRoom(exceptSession))
  ).disconnectSockets(true);
}

/** Ends the live connections of one sign-in session (logout, that device signed out). */
export function disconnectSession(sessionId: string) {
  if (!io) return;
  io.in(sessionRoom(sessionId)).disconnectSockets(true);
}
