// Notifications: written by services and jobs, read by each user for themselves.
// Every function runs inside the caller's tenant context.
import { Types } from 'mongoose';
import { afterCommit } from '../../db/transaction.js';
import { emitToUser } from '../../realtime/hub.js';
import { User } from '../users/user.model.js';
import {
  Notification,
  type NotificationDocument,
  type NotificationType,
} from './notification.model.js';

export interface NewNotification {
  type: NotificationType;
  title: string;
  body?: string | null;
  leadId?: Types.ObjectId | null;
  importId?: Types.ObjectId | null;
  followUpId?: Types.ObjectId | null;
}

export async function notifyUsers(
  userIds: (Types.ObjectId | string)[],
  notification: NewNotification,
): Promise<void> {
  if (userIds.length === 0) return;
  const created = await Notification.insertMany(
    userIds.map((userId) => ({ userId: new Types.ObjectId(userId), ...notification })),
  );
  // The bell updates at once (the 30 s poll is only a fallback). Inside a transaction, only once
  // it commits: never announce a notification that was rolled back.
  await afterCommit(() => {
    for (const n of created) {
      emitToUser(n.userId.toString(), 'notification:new', notificationView(n));
    }
  });
}

/** Every active admin of the business (e.g. leads left unassigned, PRD DIST-5). */
export async function notifyAdmins(notification: NewNotification): Promise<void> {
  const admins = await User.find({ role: 'admin', status: 'active' }).select('_id');
  await notifyUsers(
    admins.map((a) => a._id),
    notification,
  );
}

export function notificationView(n: NotificationDocument) {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body ?? null,
    leadId: n.leadId?.toString() ?? null,
    importId: n.importId?.toString() ?? null,
    readAt: n.readAt ?? null,
    createdAt: n.createdAt,
  };
}

export type NotificationsService = ReturnType<typeof createNotificationsService>;

export function createNotificationsService() {
  async function list(userId: string, query: { page: number; limit: number; unread?: boolean }) {
    const mine = { userId: new Types.ObjectId(userId) };
    const filter = { ...mine, ...(query.unread ? { readAt: null } : {}) };
    const [total, unreadCount, items] = await Promise.all([
      Notification.countDocuments(filter),
      Notification.countDocuments({ ...mine, readAt: null }),
      Notification.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
    ]);
    return {
      data: items.map(notificationView),
      unreadCount,
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  /** Marks the given notifications (or all) as read. Ids of other users are ignored. */
  async function markRead(userId: string, input: { ids?: string[]; all?: boolean }) {
    const filter: Record<string, unknown> = { userId: new Types.ObjectId(userId), readAt: null };
    if (!input.all) filter._id = { $in: (input.ids ?? []).map((id) => new Types.ObjectId(id)) };
    const result = await Notification.updateMany(filter, { $set: { readAt: new Date() } });
    const unreadCount = await Notification.countDocuments({
      userId: new Types.ObjectId(userId),
      readAt: null,
    });
    return { updated: result.modifiedCount, unreadCount };
  }

  return { list, markRead };
}
