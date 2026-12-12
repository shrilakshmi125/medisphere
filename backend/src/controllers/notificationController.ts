import { Request, Response } from 'express';
import { prisma } from '../config/prisma.js';

export async function listNotifications(req: Request, res: Response): Promise<void> {
  const userId = req.user!.id;
  const notifications = await prisma.notification.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 60
  });
  const unreadCount = await prisma.notification.count({
    where: { userId, isRead: false }
  });
  res.json({ notifications, unreadCount });
}

export async function markNotificationRead(req: Request, res: Response): Promise<void> {
  const userId = req.user!.id;
  const id = String(req.params.id);
  await prisma.notification.updateMany({
    where: { id, userId },
    data: { isRead: true, readAt: new Date() }
  });
  res.json({ message: 'Notification marked as read' });
}

export async function markAllNotificationsRead(req: Request, res: Response): Promise<void> {
  const userId = req.user!.id;
  await prisma.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true, readAt: new Date() }
  });
  res.json({ message: 'All notifications marked as read' });
}
