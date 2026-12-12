import { CaretakerPermission, RelationshipStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';

export type CaretakerPermissionKey = keyof Omit<
  CaretakerPermission,
  'id' | 'relationshipId' | 'updatedAt'
>;

export async function getCaretakerRelationship(caretakerId: string, patientId: string) {
  return prisma.caretakerPatientRelationship.findUnique({
    where: {
      patientId_caretakerId: { patientId, caretakerId }
    },
    include: {
      permissions: true
    }
  });
}

export async function assertCaretakerPermission(
  caretakerId: string,
  patientId: string,
  permissionKey: CaretakerPermissionKey
) {
  const rel = await getCaretakerRelationship(caretakerId, patientId);
  if (!rel || rel.status !== RelationshipStatus.ACTIVE || !rel.permissions) {
    throw new AppError('No active caretaker relationship found for this patient', 403);
  }
  if (!rel.permissions[permissionKey]) {
    throw new AppError(`Caretaker lacks "${permissionKey}" permission for this patient`, 403);
  }
  return rel;
}

export async function getActiveCaretakersForPatient(
  patientId: string,
  permissionKey?: CaretakerPermissionKey
) {
  const rels = await prisma.caretakerPatientRelationship.findMany({
    where: {
      patientId,
      status: RelationshipStatus.ACTIVE
    },
    include: {
      permissions: true,
      caretaker: {
        select: { id: true, fullName: true, email: true }
      }
    }
  });

  if (!permissionKey) return rels;
  return rels.filter((r) => Boolean(r.permissions?.[permissionKey]));
}
