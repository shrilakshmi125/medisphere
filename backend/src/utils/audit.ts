import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';

export async function logAudit(params: {
  actorId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: params.actorId ?? null,
        action: params.action,
        resourceType: params.resourceType,
        resourceId: params.resourceId ?? null,
        metadata: (params.metadata as Prisma.InputJsonValue | undefined) ?? undefined,
        ipAddress: params.ipAddress ?? null
      }
    });
  } catch (err) {
    console.error('[audit] Failed to write audit log:', err);
  }
}
