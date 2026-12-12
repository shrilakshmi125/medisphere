import { RelationshipStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { getActiveCaretakersForPatient } from './caretakerAccessService.js';
import { createNotification } from './notificationService.js';

export async function notifyDonorRequestParties(
  requestId: string,
  actorId: string,
  input: { type: string; title: string; body: string },
  includeDonors = false
): Promise<void> {
  const request = await prisma.donorRequest.findUniqueOrThrow({
    where: { id: requestId },
    select: {
      createdById: true,
      doctorId: true,
      patientId: true,
      responses: { select: { donorId: true } }
    }
  });
  const recipients = new Set<string>([request.createdById]);
  if (request.doctorId) recipients.add(request.doctorId);

  if (request.patientId) {
    recipients.add(request.patientId);
    const [doctors, caretakers] = await Promise.all([
      prisma.patientDoctorRelationship.findMany({
        where: { patientId: request.patientId, status: RelationshipStatus.ACTIVE },
        select: { doctorId: true }
      }),
      getActiveCaretakersForPatient(request.patientId, 'assistDonorRequests')
    ]);
    doctors.forEach((relationship) => recipients.add(relationship.doctorId));
    caretakers.forEach((caretaker) => recipients.add(caretaker.caretakerId));
  }

  if (includeDonors) {
    request.responses.forEach((response) => recipients.add(response.donorId));
  }

  await Promise.all(
    [...recipients]
      .filter((userId) => userId !== actorId)
      .map((userId) =>
        createNotification({
          userId,
          ...input,
          entityType: 'DonorRequest',
          entityId: requestId
        })
      )
  );
}
