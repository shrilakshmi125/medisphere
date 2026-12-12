import { prisma } from '../config/prisma.js';
import { getIO } from '../config/socket.js';

export interface CreateNotificationInput {
  userId: string;
  type: string;
  title: string;
  body: string;
  entityType?: string;
  entityId?: string;
  dedupeKey?: string;
}

export async function createNotification(input: CreateNotificationInput) {
  if (input.dedupeKey) {
    const created = await prisma.notification.createMany({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        dedupeKey: input.dedupeKey
      },
      skipDuplicates: true
    });
    const notification = await prisma.notification.findUniqueOrThrow({
      where: { dedupeKey: input.dedupeKey }
    });
    if (created.count === 0) {
      return notification;
    }

    const io = getIO();
    if (io) {
      io.to(`user:${input.userId}`).emit('notification:new', notification);
    }
    return notification;
  }

  const notification = await prisma.notification.create({
    data: {
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      dedupeKey: null
    }
  });

  const io = getIO();
  if (io) {
    io.to(`user:${input.userId}`).emit('notification:new', notification);
  }
  return notification;
}

export async function createBulkNotifications(inputs: CreateNotificationInput[]) {
  const results = [];
  for (const item of inputs) {
    results.push(await createNotification(item));
  }
  return results;
}
