import { Request, Response } from 'express';
import { MedicalRecordAccessStatus, RelationshipStatus, UserRole } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { generateSecureToken } from '../utils/crypto.js';
import { createNotification } from '../services/notificationService.js';
import { logAudit } from '../utils/audit.js';

export async function inviteCaretaker(req: Request, res: Response): Promise<void> {
  const patientId = req.user!.id;
  const { caretakerEmail, relationship } = req.body;

  if (!caretakerEmail || !relationship) {
    throw new AppError('Caretaker email and relationship are required', 400);
  }

  const email = String(caretakerEmail).trim().toLowerCase();
  const caretaker = await prisma.user.findUnique({ where: { email } });
  if (!caretaker || caretaker.role !== UserRole.CARETAKER) {
    throw new AppError('No registered caretaker account found with that email', 404);
  }

  const rel = await prisma.$transaction(async (tx) => {
    const existing = await tx.caretakerPatientRelationship.findUnique({
      where: { patientId_caretakerId: { patientId, caretakerId: caretaker.id } }
    });

    if (existing) {
      const updated = await tx.caretakerPatientRelationship.update({
        where: { id: existing.id },
        data: {
          relationship,
          status: RelationshipStatus.PENDING,
          invitedBy: UserRole.PATIENT,
          inviteCode: generateSecureToken(8)
        },
        include: { permissions: true }
      });
      return updated;
    }

    const created = await tx.caretakerPatientRelationship.create({
      data: {
        patientId,
        caretakerId: caretaker.id,
        relationship,
        status: RelationshipStatus.PENDING,
        invitedBy: UserRole.PATIENT,
        inviteCode: generateSecureToken(8)
      }
    });

    await tx.caretakerPermission.create({
      data: { relationshipId: created.id }
    });

    return tx.caretakerPatientRelationship.findUnique({
      where: { id: created.id },
      include: { permissions: true }
    });
  });

  await createNotification({
    userId: caretaker.id,
    type: 'CARETAKER_INVITATION',
    title: 'New Patient Care Invitation',
    body: `${req.user!.fullName} invited you to link as their caretaker (${relationship}).`,
    entityType: 'CaretakerPatientRelationship',
    entityId: rel!.id
  });

  await logAudit({
    actorId: patientId,
    action: 'CARETAKER_INVITED',
    resourceType: 'CaretakerPatientRelationship',
    resourceId: rel!.id,
    metadata: { caretakerId: caretaker.id },
    ipAddress: req.ip
  });

  res.status(201).json({ relationship: rel });
}

export async function listCaretakerLinks(req: Request, res: Response): Promise<void> {
  const actor = req.user!;

  if (actor.role === UserRole.PATIENT) {
    const links = await prisma.caretakerPatientRelationship.findMany({
      where: { patientId: actor.id },
      include: {
        caretaker: {
          select: { id: true, fullName: true, email: true, phone: true, profileImageUrl: true }
        },
        permissions: true
      },
      orderBy: { updatedAt: 'desc' }
    });
    res.json({ links });
    return;
  }

  if (actor.role === UserRole.CARETAKER) {
    const links = await prisma.caretakerPatientRelationship.findMany({
      where: { caretakerId: actor.id },
      include: {
        patient: {
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true,
            profileImageUrl: true,
            patientProfile: { include: { location: true } },
            patientDoctors: {
              where: { status: 'ACTIVE' },
              include: {
                doctor: {
                  select: {
                    id: true,
                    fullName: true,
                    doctorProfile: { select: { specialization: true, hospitalName: true } }
                  }
                }
              }
            }
          }
        },
        permissions: true
      },
      orderBy: { updatedAt: 'desc' }
    });
    res.json({ links });
    return;
  }

  throw new AppError('Only patients and caretakers manage caretaker links', 403);
}

export async function respondToCaretakerLink(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const relationshipId = String(req.params.id);
  const { action } = req.body as { action: 'ACCEPT' | 'REJECT' | 'REVOKE' };

  const rel = await prisma.caretakerPatientRelationship.findUnique({
    where: { id: relationshipId },
    include: {
      patient: { select: { id: true, fullName: true } },
      caretaker: { select: { id: true, fullName: true } }
    }
  });
  if (!rel) {
    throw new AppError('Caretaker link not found', 404);
  }

  const isPatient = actor.role === UserRole.PATIENT && rel.patientId === actor.id;
  const isCaretaker = actor.role === UserRole.CARETAKER && rel.caretakerId === actor.id;
  if (!isPatient && !isCaretaker) {
    throw new AppError('Not authorised for this caretaker link', 403);
  }

  let newStatus: RelationshipStatus;
  if (action === 'ACCEPT') {
    if (rel.status !== RelationshipStatus.PENDING) {
      throw new AppError('Only pending invitations can be accepted', 400);
    }
    // Only the invited party (opposite of invitedBy) can accept
    if (rel.invitedBy === actor.role) {
      throw new AppError('Waiting for the other party to accept the invitation', 403);
    }
    newStatus = RelationshipStatus.ACTIVE;
  } else if (action === 'REJECT') {
    newStatus = RelationshipStatus.REJECTED;
  } else if (action === 'REVOKE') {
    newStatus = RelationshipStatus.REVOKED;
  } else {
    throw new AppError('Invalid action', 400);
  }

  const updated = await prisma.caretakerPatientRelationship.update({
    where: { id: relationshipId },
    data: { status: newStatus },
    include: { permissions: true }
  });

  if (action === 'REVOKE' || action === 'REJECT') {
    await prisma.medicalRecordAccess.updateMany({
      where: {
        userId: rel.caretakerId,
        record: { patientId: rel.patientId },
        canView: true
      },
      data: {
        canView: false,
        status: action === 'REVOKE'
          ? MedicalRecordAccessStatus.REVOKED
          : MedicalRecordAccessStatus.REJECTED,
        revokedAt: new Date()
      }
    });
  }

  const notifyId = isPatient ? rel.caretakerId : rel.patientId;
  await createNotification({
    userId: notifyId,
    type: `CARETAKER_LINK_${action}`,
    title: `Caretaker Link ${newStatus}`,
    body: `${actor.fullName} marked the caretaker link as ${newStatus}.`,
    entityType: 'CaretakerPatientRelationship',
    entityId: relationshipId
  });

  await logAudit({
    actorId: actor.id,
    action: `CARETAKER_LINK_${action}`,
    resourceType: 'CaretakerPatientRelationship',
    resourceId: relationshipId,
    ipAddress: req.ip
  });

  res.json({ relationship: updated });
}

export async function updateCaretakerPermissions(req: Request, res: Response): Promise<void> {
  const patientId = req.user!.id;
  const relationshipId = String(req.params.id);

  const rel = await prisma.caretakerPatientRelationship.findUnique({
    where: { id: relationshipId }
  });
  if (!rel || rel.patientId !== patientId) {
    throw new AppError('Caretaker link not found', 404);
  }

  const permissions = await prisma.caretakerPermission.upsert({
    where: { relationshipId },
    create: { relationshipId, ...req.body },
    update: req.body
  });

  await createNotification({
    userId: rel.caretakerId,
    type: 'CARETAKER_PERMISSIONS_UPDATED',
    title: 'Caretaker Permissions Updated',
    body: `${req.user!.fullName} updated your care permissions.`,
    entityType: 'CaretakerPatientRelationship',
    entityId: relationshipId
  });

  await logAudit({
    actorId: patientId,
    action: 'CARETAKER_PERMISSIONS_UPDATED',
    resourceType: 'CaretakerPermission',
    resourceId: permissions.id,
    metadata: req.body,
    ipAddress: req.ip
  });

  res.json({ permissions });
}
