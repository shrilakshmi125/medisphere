import { Request, Response } from 'express';
import {
  MedicalRecordAccessStatus,
  RecordAuditAction,
  RelationshipStatus,
  UserRole
} from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  deleteStoredFile,
  readStoredFileBuffer,
  saveUploadedFile
} from '../services/fileStorageService.js';
import { assertCaretakerPermission, getActiveCaretakersForPatient } from '../services/caretakerAccessService.js';
import { createNotification } from '../services/notificationService.js';
import { logAudit } from '../utils/audit.js';
import { recordUploadMetaSchema } from '../validation/schemas.js';

async function canAccessMedicalRecord(
  userId: string,
  role: UserRole,
  record: { id: string; patientId: string }
): Promise<boolean> {
  if (role === UserRole.PATIENT && record.patientId === userId) {
    return true;
  }

  // Explicit grant check for Doctors or Caretakers
  const explicit = await prisma.medicalRecordAccess.findUnique({
    where: {
      recordId_userId: { recordId: record.id, userId }
    }
  });
  if (
    explicit &&
    explicit.canView &&
    explicit.status === MedicalRecordAccessStatus.APPROVED &&
    !explicit.revokedAt &&
    (!explicit.expiresAt || explicit.expiresAt.getTime() > Date.now())
  ) {
    if (role === UserRole.DOCTOR) {
      const relationship = await prisma.patientDoctorRelationship.findUnique({
        where: { patientId_doctorId: { patientId: record.patientId, doctorId: userId } }
      });
      return Boolean(relationship && relationship.status === RelationshipStatus.ACTIVE);
    }
    if (role === UserRole.CARETAKER) {
      const relationship = await prisma.caretakerPatientRelationship.findUnique({
        where: { patientId_caretakerId: { patientId: record.patientId, caretakerId: userId } },
        include: { permissions: true }
      });
      return Boolean(
        relationship &&
          relationship.status === RelationshipStatus.ACTIVE &&
          relationship.permissions?.viewMedicalRecords
      );
    }
  }

  return false;
}

export async function uploadMedicalRecord(req: Request, res: Response): Promise<void> {
  if (!req.file) {
    throw new AppError('Please attach a PDF, JPG, JPEG, or PNG file', 400);
  }

  const parsed = recordUploadMetaSchema.parse(req.body);
  const actor = req.user!;

  let patientId = actor.id;
  if (actor.role === UserRole.PATIENT) {
    patientId = actor.id;
  } else if (actor.role === UserRole.DOCTOR) {
    if (!parsed.patientId) {
      throw new AppError('patientId is required when a doctor uploads a record', 400);
    }
    const rel = await prisma.patientDoctorRelationship.findUnique({
      where: { patientId_doctorId: { patientId: parsed.patientId, doctorId: actor.id } }
    });
    if (!rel || rel.status !== RelationshipStatus.ACTIVE) {
      throw new AppError('No active relationship with this patient', 403);
    }
    patientId = parsed.patientId;
  } else if (actor.role === UserRole.CARETAKER) {
    if (!parsed.patientId) {
      throw new AppError('patientId is required when a caretaker uploads a record', 400);
    }
    await assertCaretakerPermission(actor.id, parsed.patientId, 'viewMedicalRecords');
    patientId = parsed.patientId;
  } else {
    throw new AppError('Donors cannot upload patient medical records', 403);
  }

  const stored = await saveUploadedFile({
    buffer: req.file.buffer,
    originalName: req.file.originalname,
    mimeType: req.file.mimetype,
    folder: `records/${patientId}`
  });

  const record = await prisma.$transaction(async (tx) => {
    const created = await tx.medicalRecord.create({
      data: {
        patientId,
        uploadedById: actor.id,
        title: parsed.title,
        category: parsed.category,
        description: parsed.description ?? null,
        fileName: req.file!.originalname,
        mimeType: req.file!.mimetype,
        fileSize: req.file!.size,
        storageProvider: stored.storageProvider,
        storageKey: stored.storageKey,
        fileUrl: stored.fileUrl,
        recordDate: parsed.recordDate ? new Date(parsed.recordDate) : new Date()
      }
    });

    if (actor.id !== patientId) {
      await tx.medicalRecordAccess.create({
        data: {
          recordId: created.id,
          userId: actor.id,
          grantedById: patientId,
          canView: true,
          status: MedicalRecordAccessStatus.APPROVED,
          grantedAt: new Date()
        }
      });
    }

    await tx.medicalRecordAudit.create({
      data: {
        recordId: created.id,
        accessedById: actor.id,
        action: RecordAuditAction.UPLOAD,
        ipAddress: req.ip ?? null
      }
    });

    return created;
  });

  if (actor.id !== patientId) {
    await createNotification({
      userId: patientId,
      type: 'MEDICAL_RECORD_UPLOADED',
      title: 'New Medical Record Added',
      body: `${actor.fullName} uploaded "${record.title}".`,
      entityType: 'MedicalRecord',
      entityId: record.id
    });
  }

  const caretakers = await getActiveCaretakersForPatient(patientId, 'viewMedicalRecords');
  for (const ct of caretakers) {
    if (ct.caretakerId !== actor.id) {
      await createNotification({
        userId: ct.caretakerId,
        type: 'CARETAKER_RECORD_UPDATE',
        title: 'Medical Record Added',
        body: `A new medical record "${record.title}" was added.`,
        entityType: 'MedicalRecord',
        entityId: record.id
      });
    }
  }

  res.status(201).json({ record });
}

export async function listMedicalRecords(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const patientIdQuery = typeof req.query.patientId === 'string' ? req.query.patientId : undefined;
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;

  let records;
  if (actor.role === UserRole.PATIENT) {
    records = await prisma.medicalRecord.findMany({
      where: {
        patientId: actor.id,
        ...(category ? { category: category as never } : {})
      },
      include: {
        accessList: {
          include: { user: { select: { id: true, fullName: true, role: true, email: true } } }
        },
        audits: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          include: { accessedBy: { select: { id: true, fullName: true, role: true } } }
        }
      },
      orderBy: { recordDate: 'desc' }
    });
  } else if (actor.role === UserRole.DOCTOR) {
    records = await prisma.medicalRecord.findMany({
      where: {
        ...(patientIdQuery ? { patientId: patientIdQuery } : {}),
        ...(category ? { category: category as never } : {}),
        patient: {
          patientDoctors: {
            some: { doctorId: actor.id, status: RelationshipStatus.ACTIVE }
          }
        },
        accessList: {
          some: {
            userId: actor.id,
            canView: true,
            status: MedicalRecordAccessStatus.APPROVED,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
          }
        }
      },
      include: {
        patient: { select: { id: true, fullName: true, email: true } }
      },
      orderBy: { recordDate: 'desc' }
    });
  } else if (actor.role === UserRole.CARETAKER) {
    const links = await prisma.caretakerPatientRelationship.findMany({
      where: {
        caretakerId: actor.id,
        status: RelationshipStatus.ACTIVE,
        permissions: { viewMedicalRecords: true }
      },
      select: { patientId: true }
    });
    const allowedPatientIds = links.map((l) => l.patientId);
    if (patientIdQuery && !allowedPatientIds.includes(patientIdQuery)) {
      throw new AppError('Not authorised to view medical records for this patient', 403);
    }

    records = await prisma.medicalRecord.findMany({
      where: {
        ...(category ? { category: category as never } : {}),
        patientId: { in: patientIdQuery ? [patientIdQuery] : allowedPatientIds },
        accessList: {
          some: {
            userId: actor.id,
            canView: true,
            status: MedicalRecordAccessStatus.APPROVED,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
          }
        }
      },
      include: {
        patient: { select: { id: true, fullName: true, email: true } }
      },
      orderBy: { recordDate: 'desc' }
    });
  } else {
    throw new AppError('Donors cannot access medical records', 403);
  }

  res.json({ records });
}

export async function viewMedicalRecordFile(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const recordId = String(req.params.id);
  const download = req.query.download === 'true';

  const record = await prisma.medicalRecord.findUnique({ where: { id: recordId } });
  if (!record) {
    throw new AppError('Medical record not found', 404);
  }

  const allowed = await canAccessMedicalRecord(actor.id, actor.role, record);
  if (!allowed) {
    throw new AppError('Access denied to this medical document', 403);
  }

  const buffer = await readStoredFileBuffer({
    storageProvider: record.storageProvider,
    storageKey: record.storageKey,
    mimeType: record.mimeType
  });

  await prisma.medicalRecordAudit.create({
    data: {
      recordId: record.id,
      accessedById: actor.id,
      action: download ? RecordAuditAction.DOWNLOAD : RecordAuditAction.VIEW,
      ipAddress: req.ip ?? null
    }
  });

  const safeName = record.fileName.replace(/["\r\n]/g, '_');
  res.setHeader('Content-Type', record.mimeType);
  res.setHeader(
    'Content-Disposition',
    `${download ? 'attachment' : 'inline'}; filename="${safeName}"`
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buffer);
}

export async function requestRecordAccess(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const recordId = String(req.params.id);
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';

  if (!reason) {
    throw new AppError('A reason is required when requesting medical record access', 400);
  }

  const record = await prisma.medicalRecord.findUnique({
    where: { id: recordId },
    select: { id: true, patientId: true, title: true }
  });
  if (!record) {
    throw new AppError('Medical record not found', 404);
  }

  if (actor.role === UserRole.DOCTOR) {
    const relationship = await prisma.patientDoctorRelationship.findUnique({
      where: { patientId_doctorId: { patientId: record.patientId, doctorId: actor.id } }
    });
    if (!relationship || relationship.status !== RelationshipStatus.ACTIVE) {
      throw new AppError('A doctor must have an active relationship with the patient', 403);
    }
  } else {
    await assertCaretakerPermission(actor.id, record.patientId, 'viewMedicalRecords');
  }

  const access = await prisma.medicalRecordAccess.upsert({
    where: { recordId_userId: { recordId, userId: actor.id } },
    create: {
      recordId,
      userId: actor.id,
      grantedById: record.patientId,
      canView: false,
      status: MedicalRecordAccessStatus.PENDING,
      reason,
      requestedAt: new Date()
    },
    update: {
      canView: false,
      status: MedicalRecordAccessStatus.PENDING,
      reason,
      expiresAt: null,
      revokedAt: null,
      grantedAt: null,
      requestedAt: new Date()
    }
  });

  await createNotification({
    userId: record.patientId,
    type: 'RECORD_ACCESS_REQUESTED',
    title: 'Medical Record Access Request',
    body: `${actor.fullName} (${actor.role.toLowerCase()}) requested access to "${record.title}".`,
    entityType: 'MedicalRecordAccess',
    entityId: access.id
  });

  await logAudit({
    actorId: actor.id,
    action: 'MEDICAL_RECORD_ACCESS_REQUESTED',
    resourceType: 'MedicalRecordAccess',
    resourceId: access.id,
    metadata: { recordId, patientId: record.patientId },
    ipAddress: req.ip
  });

  res.status(201).json({ access });
}

export async function listRecordAccessRequests(req: Request, res: Response): Promise<void> {
  const actor = req.user!;

  const accesses = await prisma.medicalRecordAccess.findMany({
    where:
      actor.role === UserRole.PATIENT
        ? { record: { patientId: actor.id } }
        : {
            userId: actor.id,
            ...(actor.role === UserRole.DOCTOR || actor.role === UserRole.CARETAKER ? {} : { id: 'never' })
          },
    include: {
      record: { select: { id: true, title: true, category: true, patientId: true } },
      user: { select: { id: true, fullName: true, role: true } }
    },
    orderBy: { requestedAt: 'desc' }
  });

  const now = Date.now();
  res.json({
    requests: accesses.map((access) => {
      let status = access.status;
      if (status === MedicalRecordAccessStatus.APPROVED && access.revokedAt) {
        status = MedicalRecordAccessStatus.REVOKED;
      }
      if (
        status === MedicalRecordAccessStatus.APPROVED &&
        access.expiresAt &&
        access.expiresAt.getTime() <= now
      ) {
        status = MedicalRecordAccessStatus.EXPIRED;
      }
      return { ...access, status };
    })
  });
}

export async function updateRecordAccess(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const recordId = String(req.params.id);
  const { targetUserId, canView, expiresAt } = req.body;

  const record = await prisma.medicalRecord.findUnique({ where: { id: recordId } });
  if (!record) {
    throw new AppError('Medical record not found', 404);
  }
  if (record.patientId !== actor.id) {
    throw new AppError('Only the patient owner can manage medical record permissions', 403);
  }

  const targetUser = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, role: true, fullName: true }
  });
  if (!targetUser || (targetUser.role !== UserRole.DOCTOR && targetUser.role !== UserRole.CARETAKER)) {
    throw new AppError('Access can only be granted to linked doctors or caretakers', 400);
  }
  if (targetUser.role === UserRole.DOCTOR) {
    const relationship = await prisma.patientDoctorRelationship.findUnique({
      where: { patientId_doctorId: { patientId: actor.id, doctorId: targetUser.id } }
    });
    if (!relationship || relationship.status !== RelationshipStatus.ACTIVE) {
      throw new AppError('The target doctor is not an active linked doctor', 403);
    }
  } else {
    await assertCaretakerPermission(targetUser.id, actor.id, 'viewMedicalRecords');
  }

  if (canView && expiresAt) {
    const expires = new Date(expiresAt);
    if (Number.isNaN(expires.getTime()) || expires <= new Date()) {
      throw new AppError('expiresAt must be a valid future date', 400);
    }
  }

  const now = new Date();
  const nextExpiresAt = canView && expiresAt ? new Date(expiresAt) : null;
  const existing = await prisma.medicalRecordAccess.findUnique({
    where: { recordId_userId: { recordId, userId: targetUserId } }
  });
  const nextStatus = canView
    ? MedicalRecordAccessStatus.APPROVED
    : existing?.status === MedicalRecordAccessStatus.PENDING
      ? MedicalRecordAccessStatus.REJECTED
      : MedicalRecordAccessStatus.REVOKED;

  const access = await prisma.medicalRecordAccess.upsert({
    where: { recordId_userId: { recordId, userId: targetUserId } },
    create: {
      recordId,
      userId: targetUserId,
      grantedById: actor.id,
      canView: Boolean(canView),
      status: nextStatus,
      expiresAt: nextExpiresAt,
      grantedAt: canView ? now : null,
      revokedAt: canView ? null : now
    },
    update: {
      canView: Boolean(canView),
      status: nextStatus,
      expiresAt: nextExpiresAt,
      grantedAt: canView ? now : null,
      revokedAt: canView ? null : now
    }
  });

  await prisma.medicalRecordAudit.create({
    data: {
      recordId,
      accessedById: actor.id,
      action: canView ? RecordAuditAction.GRANT_ACCESS : RecordAuditAction.REVOKE_ACCESS,
      ipAddress: req.ip ?? null
    }
  });

  await logAudit({
    actorId: actor.id,
    action:
      nextStatus === MedicalRecordAccessStatus.REJECTED
        ? 'MEDICAL_RECORD_ACCESS_REJECTED'
        : canView
          ? 'MEDICAL_RECORD_ACCESS_GRANTED'
          : 'MEDICAL_RECORD_ACCESS_REVOKED',
    resourceType: 'MedicalRecordAccess',
    resourceId: access.id,
    metadata: { recordId, targetUserId },
    ipAddress: req.ip
  });

  await createNotification({
    userId: targetUserId,
    type:
      nextStatus === MedicalRecordAccessStatus.REJECTED
        ? 'RECORD_ACCESS_REJECTED'
        : canView
          ? 'RECORD_ACCESS_GRANTED'
          : 'RECORD_ACCESS_REVOKED',
    title:
      nextStatus === MedicalRecordAccessStatus.REJECTED
        ? 'Medical Record Access Request Rejected'
        : canView
          ? 'Medical Record Shared With You'
          : 'Medical Record Access Revoked',
    body: `${actor.fullName} ${
      nextStatus === MedicalRecordAccessStatus.REJECTED
        ? 'rejected your request for'
        : canView
          ? 'granted you access to'
          : 'revoked your access to'
    } "${record.title}".`,
    entityType: 'MedicalRecord',
    entityId: recordId
  });

  res.json({ access });
}

export async function deleteMedicalRecord(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const recordId = String(req.params.id);
  const record = await prisma.medicalRecord.findUnique({ where: { id: recordId } });
  if (!record) {
    throw new AppError('Medical record not found', 404);
  }

  let permitted = false;
  if (actor.role === UserRole.PATIENT && record.patientId === actor.id) {
    permitted = true;
  } else if (actor.role === UserRole.CARETAKER) {
    await assertCaretakerPermission(actor.id, record.patientId, 'viewMedicalRecords');
    const hasAccess = await canAccessMedicalRecord(actor.id, actor.role, record);
    if (hasAccess || record.uploadedById === actor.id) {
      permitted = true;
    }
  }

  if (!permitted) {
    throw new AppError('Not authorised to delete this medical record', 403);
  }

  await deleteStoredFile({
    storageProvider: record.storageProvider,
    storageKey: record.storageKey,
    mimeType: record.mimeType
  });

  await prisma.medicalRecord.delete({ where: { id: recordId } });
  await logAudit({
    actorId: actor.id,
    action: 'MEDICAL_RECORD_DELETED',
    resourceType: 'MedicalRecord',
    resourceId: recordId,
    metadata: { patientId: record.patientId, fileName: record.fileName },
    ipAddress: req.ip
  });

  if (actor.id !== record.patientId) {
    await createNotification({
      userId: record.patientId,
      type: 'MEDICAL_RECORD_DELETED',
      title: 'Medical Record Deleted',
      body: `${actor.fullName} deleted "${record.title}".`,
      entityType: 'MedicalRecord',
      entityId: recordId
    });
  }

  res.json({ message: 'Medical record deleted' });
}
