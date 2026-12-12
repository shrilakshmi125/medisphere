import { Request, Response } from 'express';
import {
  PrescriptionAccessStatus,
  PrescriptionStatus,
  RelationshipStatus,
  UserRole
} from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { createNotification } from '../services/notificationService.js';
import {
  assertCaretakerPermission,
  getActiveCaretakersForPatient
} from '../services/caretakerAccessService.js';
import { logAudit } from '../utils/audit.js';

export async function createPrescription(req: Request, res: Response): Promise<void> {
  const doctorId = req.user!.id;
  const {
    patientId,
    appointmentId,
    status = PrescriptionStatus.ISSUED,
    diagnosis,
    notes,
    validUntil,
    parentPrescriptionId,
    items
  } = req.body;

  // Verify doctor-patient relationship or appointment exists
  const rel = await prisma.patientDoctorRelationship.findUnique({
    where: { patientId_doctorId: { patientId, doctorId } }
  });
  if (!rel || rel.status !== RelationshipStatus.ACTIVE) {
    throw new AppError('You do not have an active patient relationship to prescribe for this patient', 403);
  }

  const created = await prisma.$transaction(async (tx) => {
    let version = 1;
    if (parentPrescriptionId) {
      const parent = await tx.prescription.findUnique({
        where: { id: parentPrescriptionId }
      });
      if (!parent || parent.doctorId !== doctorId || parent.patientId !== patientId) {
        throw new AppError('Referenced parent prescription not found', 404);
      }
      version = parent.version + 1;
      if (status === PrescriptionStatus.ISSUED) {
        await tx.prescription.update({
          where: { id: parent.id },
          data: { isLatest: false }
        });
      }
    }

    if (status === PrescriptionStatus.ISSUED) {
      await tx.prescription.updateMany({
        where: {
          patientId,
          status: PrescriptionStatus.ISSUED,
          isLatest: true,
          ...(parentPrescriptionId ? { id: { not: parentPrescriptionId } } : {})
        },
        data: { isLatest: false }
      });
    }

    return tx.prescription.create({
      data: {
        patientId,
        doctorId,
        appointmentId: appointmentId ?? null,
        status,
        diagnosis: diagnosis ?? null,
        notes: notes ?? null,
        version,
        parentPrescriptionId: parentPrescriptionId ?? null,
        isLatest: status === PrescriptionStatus.ISSUED,
        validUntil: validUntil ? new Date(validUntil) : null,
        items: {
          create: items.map((item: {
            medicineName: string;
            dosage: string;
            frequency: string;
            durationDays: number;
            instructions?: string | null;
            reminderTimes: string[];
          }) => ({
            medicineName: item.medicineName,
            dosage: item.dosage,
            frequency: item.frequency,
            durationDays: item.durationDays,
            instructions: item.instructions ?? null,
            reminderTimes: item.reminderTimes ?? []
          }))
        }
      },
      include: {
        items: true,
        doctor: { select: { id: true, fullName: true } },
        patient: { select: { id: true, fullName: true } }
      }
    });
  });

  if (created.status === PrescriptionStatus.ISSUED) {
    await createNotification({
      userId: patientId,
      type: parentPrescriptionId ? 'PRESCRIPTION_UPDATED' : 'PRESCRIPTION_CREATED',
      title: parentPrescriptionId ? 'Prescription Updated (New Revision)' : 'New Prescription Issued',
      body: `Dr. ${created.doctor.fullName} issued prescription v${created.version} (${created.items.length} medicine(s)).`,
      entityType: 'Prescription',
      entityId: created.id
    });

    const caretakers = await getActiveCaretakersForPatient(patientId, 'viewPrescriptions');
    for (const ct of caretakers) {
      await createNotification({
        userId: ct.caretakerId,
        type: 'CARETAKER_PRESCRIPTION_UPDATE',
        title: `Prescription Issued for ${created.patient.fullName}`,
        body: `Dr. ${created.doctor.fullName} issued prescription v${created.version}.`,
        entityType: 'Prescription',
        entityId: created.id
      });
    }
  }

  await logAudit({
    actorId: doctorId,
    action:
      created.status === PrescriptionStatus.DRAFT
        ? 'PRESCRIPTION_DRAFT_CREATED'
        : parentPrescriptionId
          ? 'PRESCRIPTION_REVISED'
          : 'PRESCRIPTION_CREATED',
    resourceType: 'Prescription',
    resourceId: created.id,
    metadata: { patientId, version: created.version, status: created.status },
    ipAddress: req.ip
  });

  res.status(201).json({ prescription: created });
}

export async function updatePrescription(req: Request, res: Response): Promise<void> {
  const doctorId = req.user!.id;
  const prescriptionId = String(req.params.id);
  const { status, diagnosis, notes, validUntil, items } = req.body;

  const existing = await prisma.prescription.findUnique({
    where: { id: prescriptionId },
    include: { items: true }
  });
  if (!existing || existing.doctorId !== doctorId) {
    throw new AppError('Prescription not found', 404);
  }
  if (existing.status !== PrescriptionStatus.DRAFT) {
    throw new AppError('Only draft prescriptions can be edited directly. Issue a revision instead.', 400);
  }

  const nextStatus = status ?? existing.status;

  const updated = await prisma.$transaction(async (tx) => {
    if (nextStatus === PrescriptionStatus.ISSUED) {
      await tx.prescription.updateMany({
        where: {
          patientId: existing.patientId,
          status: PrescriptionStatus.ISSUED,
          isLatest: true,
          id: { not: prescriptionId }
        },
        data: { isLatest: false }
      });
    }

    if (Array.isArray(items)) {
      await tx.prescriptionItem.deleteMany({ where: { prescriptionId } });
    }

    return tx.prescription.update({
      where: { id: prescriptionId },
      data: {
        status: nextStatus,
        isLatest: nextStatus === PrescriptionStatus.ISSUED,
        ...(diagnosis !== undefined ? { diagnosis } : {}),
        ...(notes !== undefined ? { notes } : {}),
        ...(validUntil !== undefined
          ? { validUntil: validUntil ? new Date(validUntil) : null }
          : {}),
        ...(Array.isArray(items)
          ? {
              items: {
                create: items.map((item: {
                  medicineName: string;
                  dosage: string;
                  frequency: string;
                  durationDays: number;
                  instructions?: string | null;
                  reminderTimes: string[];
                }) => ({
                  medicineName: item.medicineName,
                  dosage: item.dosage,
                  frequency: item.frequency,
                  durationDays: item.durationDays,
                  instructions: item.instructions ?? null,
                  reminderTimes: item.reminderTimes ?? []
                }))
              }
            }
          : {})
      },
      include: {
        items: true,
        doctor: { select: { id: true, fullName: true } },
        patient: { select: { id: true, fullName: true } }
      }
    });
  });

  if (updated.status === PrescriptionStatus.ISSUED) {
    await createNotification({
      userId: updated.patientId,
      type: 'PRESCRIPTION_CREATED',
      title: 'New Prescription Issued',
      body: `Dr. ${updated.doctor.fullName} issued prescription v${updated.version} (${updated.items.length} medicine(s)).`,
      entityType: 'Prescription',
      entityId: updated.id
    });
    const caretakers = await getActiveCaretakersForPatient(updated.patientId, 'viewPrescriptions');
    for (const ct of caretakers) {
      await createNotification({
        userId: ct.caretakerId,
        type: 'CARETAKER_PRESCRIPTION_UPDATE',
        title: `Prescription Issued for ${updated.patient.fullName}`,
        body: `Dr. ${updated.doctor.fullName} issued prescription v${updated.version}.`,
        entityType: 'Prescription',
        entityId: updated.id
      });
    }
  }

  await logAudit({
    actorId: doctorId,
    action: 'PRESCRIPTION_UPDATED',
    resourceType: 'Prescription',
    resourceId: updated.id,
    metadata: { status: updated.status },
    ipAddress: req.ip
  });

  res.json({ prescription: updated });
}

export async function deleteOrArchivePrescription(req: Request, res: Response): Promise<void> {
  const doctorId = req.user!.id;
  const prescriptionId = String(req.params.id);

  const existing = await prisma.prescription.findUnique({ where: { id: prescriptionId } });
  if (!existing || existing.doctorId !== doctorId) {
    throw new AppError('Prescription not found', 404);
  }
  if (existing.status === PrescriptionStatus.ARCHIVED) {
    throw new AppError('Prescription is already archived', 400);
  }

  if (existing.status === PrescriptionStatus.DRAFT) {
    await prisma.prescription.delete({ where: { id: prescriptionId } });
    await logAudit({
      actorId: doctorId,
      action: 'PRESCRIPTION_DRAFT_DELETED',
      resourceType: 'Prescription',
      resourceId: prescriptionId,
      ipAddress: req.ip
    });
    res.json({ message: 'Draft prescription deleted', mode: 'deleted' });
    return;
  }

  const archived = await prisma.prescription.update({
    where: { id: prescriptionId },
    data: {
      status: PrescriptionStatus.ARCHIVED,
      isLatest: false,
      archivedAt: new Date()
    }
  });

  await logAudit({
    actorId: doctorId,
    action: 'PRESCRIPTION_ARCHIVED',
    resourceType: 'Prescription',
    resourceId: prescriptionId,
    ipAddress: req.ip
  });

  res.json({ message: 'Prescription archived', mode: 'archived', prescription: archived });
}

async function getActivePrescriptionGrants(requesterId: string) {
  return prisma.prescriptionAccess.findMany({
    where: {
      requesterId,
      status: PrescriptionAccessStatus.APPROVED,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
    },
    select: { patientId: true, prescriptionId: true }
  });
}

export async function requestPrescriptionAccess(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const { patientId, prescriptionId, reason } = req.body as {
    patientId: string;
    prescriptionId?: string;
    reason: string;
  };

  if (actor.role === UserRole.DOCTOR) {
    const relationship = await prisma.patientDoctorRelationship.findUnique({
      where: { patientId_doctorId: { patientId, doctorId: actor.id } }
    });
    if (!relationship || relationship.status !== RelationshipStatus.ACTIVE) {
      throw new AppError('An active doctor-patient relationship is required', 403);
    }
  } else {
    await assertCaretakerPermission(actor.id, patientId, 'viewPrescriptions');
  }

  if (prescriptionId) {
    const prescription = await prisma.prescription.findUnique({
      where: { id: prescriptionId },
      select: { patientId: true }
    });
    if (!prescription || prescription.patientId !== patientId) {
      throw new AppError('Prescription does not belong to this patient', 404);
    }
  }

  const duplicate = await prisma.prescriptionAccess.findFirst({
    where: {
      patientId,
      requesterId: actor.id,
      prescriptionId: prescriptionId ?? null,
      status: PrescriptionAccessStatus.PENDING
    }
  });
  if (duplicate) {
    throw new AppError('An access request for this prescription scope is already pending', 409);
  }

  const access = await prisma.prescriptionAccess.create({
    data: {
      patientId,
      requesterId: actor.id,
      grantedById: patientId,
      prescriptionId: prescriptionId ?? null,
      reason
    },
    include: {
      requester: { select: { id: true, fullName: true, role: true } },
      prescription: { select: { id: true, diagnosis: true, createdAt: true } }
    }
  });

  await createNotification({
    userId: patientId,
    type: 'PRESCRIPTION_ACCESS_REQUESTED',
    title: 'Prescription Access Request',
    body: `${actor.fullName} (${actor.role.toLowerCase()}) requested access to ${prescriptionId ? 'a prescription' : 'your prescriptions'}.`,
    entityType: 'PrescriptionAccess',
    entityId: access.id
  });
  await logAudit({
    actorId: actor.id,
    action: 'PRESCRIPTION_ACCESS_REQUESTED',
    resourceType: 'PrescriptionAccess',
    resourceId: access.id,
    metadata: { patientId, prescriptionId: prescriptionId ?? null },
    ipAddress: req.ip
  });

  res.status(201).json({ access });
}

export async function listPrescriptionAccessRequests(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  if (actor.role === UserRole.DONOR) {
    throw new AppError('Donors cannot access prescription permissions', 403);
  }
  const accesses = await prisma.prescriptionAccess.findMany({
    where:
      actor.role === UserRole.PATIENT
        ? { patientId: actor.id }
        : { requesterId: actor.id },
    include: {
      requester: { select: { id: true, fullName: true, role: true } },
      prescription: { select: { id: true, diagnosis: true, createdAt: true } }
    },
    orderBy: { requestedAt: 'desc' }
  });
  res.json({
    requests: accesses.map((access) => ({
      ...access,
      status:
        access.status === PrescriptionAccessStatus.APPROVED &&
        access.expiresAt &&
        access.expiresAt <= new Date()
          ? PrescriptionAccessStatus.EXPIRED
          : access.status
    }))
  });
}

export async function updatePrescriptionAccess(req: Request, res: Response): Promise<void> {
  const patientId = req.user!.id;
  const accessId = String(req.params.id);
  const { action, expiresInDays = 7 } = req.body as {
    action: 'APPROVE' | 'REJECT' | 'REVOKE';
    expiresInDays?: number;
  };
  const existing = await prisma.prescriptionAccess.findUnique({ where: { id: accessId } });
  if (!existing || existing.patientId !== patientId) {
    throw new AppError('Prescription access request not found', 404);
  }

  let status: PrescriptionAccessStatus;
  let expiresAt: Date | null = null;
  let grantedAt: Date | null = null;
  let revokedAt: Date | null = null;
  if (action === 'APPROVE' && existing.status === PrescriptionAccessStatus.PENDING) {
    status = PrescriptionAccessStatus.APPROVED;
    grantedAt = new Date();
    expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
  } else if (action === 'REJECT' && existing.status === PrescriptionAccessStatus.PENDING) {
    status = PrescriptionAccessStatus.REJECTED;
  } else if (action === 'REVOKE' && existing.status === PrescriptionAccessStatus.APPROVED) {
    status = PrescriptionAccessStatus.REVOKED;
    revokedAt = new Date();
  } else {
    throw new AppError('This prescription access request cannot be updated in its current state', 400);
  }

  const updated = await prisma.prescriptionAccess.update({
    where: { id: accessId },
    data: { status, expiresAt, grantedAt, revokedAt },
    include: {
      requester: { select: { id: true, fullName: true, role: true } },
      prescription: { select: { id: true, diagnosis: true, createdAt: true } }
    }
  });
  await createNotification({
    userId: existing.requesterId,
    type: `PRESCRIPTION_ACCESS_${action}`,
    title: `Prescription Access ${action.toLowerCase()}`,
    body: `The patient ${action.toLowerCase()}d your prescription access.`,
    entityType: 'PrescriptionAccess',
    entityId: existing.id
  });
  await logAudit({
    actorId: patientId,
    action: `PRESCRIPTION_ACCESS_${action}`,
    resourceType: 'PrescriptionAccess',
    resourceId: existing.id,
    metadata: { requesterId: existing.requesterId, prescriptionId: existing.prescriptionId },
    ipAddress: req.ip
  });
  res.json({ access: updated });
}

export async function listPrescriptions(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const patientIdFilter =
    typeof req.query.patientId === 'string' ? req.query.patientId : undefined;

  let where: Record<string, unknown>;
  if (actor.role === UserRole.PATIENT) {
    where = {
      patientId: actor.id,
      status: { not: PrescriptionStatus.DRAFT }
    };
  } else if (actor.role === UserRole.DOCTOR) {
    const grants = await getActivePrescriptionGrants(actor.id);
    const activeRelationships = await prisma.patientDoctorRelationship.findMany({
      where: {
        doctorId: actor.id,
        status: RelationshipStatus.ACTIVE,
        patientId: { in: grants.map((grant) => grant.patientId) }
      },
      select: { patientId: true }
    });
    const activePatientIds = new Set(activeRelationships.map((relationship) => relationship.patientId));
    const patientWideIds = [
      ...new Set(
        grants
          .filter((grant) => !grant.prescriptionId && activePatientIds.has(grant.patientId))
          .map((grant) => grant.patientId)
      )
    ];
    const prescriptionIds = grants
      .filter((grant) => activePatientIds.has(grant.patientId))
      .flatMap((grant) => grant.prescriptionId ? [grant.prescriptionId] : []);
    where = {
      OR: [
        { doctorId: actor.id },
        { patientId: { in: patientWideIds }, status: { not: PrescriptionStatus.DRAFT } },
        { id: { in: prescriptionIds }, status: { not: PrescriptionStatus.DRAFT } }
      ],
      ...(patientIdFilter ? { patientId: patientIdFilter } : {})
    };
  } else if (actor.role === UserRole.CARETAKER) {
    const links = await prisma.caretakerPatientRelationship.findMany({
      where: { caretakerId: actor.id, status: RelationshipStatus.ACTIVE },
      include: { permissions: true }
    });
    const allowedIds = links.map((l) => l.patientId);
    if (patientIdFilter && !allowedIds.includes(patientIdFilter)) {
      throw new AppError('Not authorised to view prescriptions for this patient', 403);
    }
    const permittedIds = links
      .filter((link) => Boolean(link.permissions?.viewPrescriptions))
      .map((link) => link.patientId);
    const visiblePatientIds =
      patientIdFilter && permittedIds.includes(patientIdFilter)
        ? [patientIdFilter]
        : permittedIds;
    where = {
      patientId: { in: visiblePatientIds },
      status: { not: PrescriptionStatus.DRAFT }
    };
  } else {
    throw new AppError('Donors cannot access prescriptions', 403);
  }

  const prescriptions = await prisma.prescription.findMany({
    where,
    include: {
      items: true,
      doctor: {
        select: {
          id: true,
          fullName: true,
          doctorProfile: { select: { specialization: true, hospitalName: true, isVerified: true } }
        }
      },
      patient: { select: { id: true, fullName: true } }
    },
    orderBy: [{ createdAt: 'desc' }]
  });

  res.json({ prescriptions });
}
