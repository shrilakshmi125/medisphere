import { Request, Response } from 'express';
import {
  ConversationType,
  DonorContactRequestStatus,
  DonorRequestStatus,
  DonorResponseStatus,
  RelationshipStatus,
  UserRole
} from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { getIO } from '../config/socket.js';
import { AppError } from '../middleware/errorHandler.js';
import { assertCaretakerPermission } from '../services/caretakerAccessService.js';
import { createNotification } from '../services/notificationService.js';

async function validateConversationParticipants(
  initiator: { id: string; role: UserRole },
  participantIds: string[],
  donorRequestId?: string | null,
  donorContactRequestId?: string | null,
  patientId?: string | null
) {
  const uniqueIds = Array.from(new Set([initiator.id, ...participantIds]));
  if (uniqueIds.length < 2) {
    throw new AppError('A conversation requires at least two participants', 400);
  }

  const users = await prisma.user.findMany({
    where: { id: { in: uniqueIds }, isActive: true },
    select: { id: true, role: true, fullName: true }
  });

  if (users.length !== uniqueIds.length) {
    throw new AppError('One or more conversation participants were not found', 404);
  }

  if (donorContactRequestId) {
    if (donorRequestId) {
      throw new AppError('Use one donor consent request per conversation', 400);
    }
    const contactRequest = await prisma.donorContactRequest.findUnique({
      where: { id: donorContactRequestId },
      include: { donor: { include: { donorProfile: true } } }
    });
    if (
      !contactRequest ||
      contactRequest.status !== DonorContactRequestStatus.ACCEPTED ||
      !contactRequest.donor.donorProfile?.consentOrganContact ||
      !uniqueIds.includes(contactRequest.donorId) ||
      !uniqueIds.includes(contactRequest.requesterId) ||
      uniqueIds.length !== 2
    ) {
      throw new AppError('Accepted donor contact consent is required for this conversation', 403);
    }
    return users;
  }

  // If donorRequestId is provided, verify donor coordination & consent rules
  if (donorRequestId) {
    const dReq = await prisma.donorRequest.findUnique({
      where: { id: donorRequestId },
      select: {
        createdById: true,
        doctorId: true,
        patientId: true,
        status: true,
        responses: {
          select: { donorId: true, consentToShareContact: true }
        }
      }
    });
    if (!dReq) {
      throw new AppError('Donor request not found', 404);
    }

    if (
      dReq.status === DonorRequestStatus.CANCELLED ||
      dReq.status === DonorRequestStatus.EXPIRED ||
      dReq.status === DonorRequestStatus.FULFILLED
    ) {
      throw new AppError('This donor request is no longer active', 400);
    }

    if (
      !users.some((user) => user.role === UserRole.DONOR) ||
      !users.some((user) => user.role !== UserRole.DONOR)
    ) {
      throw new AppError('Donor coordination requires a donor and an authorised requester', 400);
    }

    for (const u of users) {
      if (u.role === UserRole.DONOR) {
        const resp = dReq.responses.find((r) => r.donorId === u.id);
        if (!resp) {
          throw new AppError('Donor is not associated with this donor request', 403);
        }
        if (!resp.consentToShareContact && u.id !== initiator.id) {
          throw new AppError('Donor has not consented to communication for this request', 403);
        }
        continue;
      }

      if (u.role === UserRole.CARETAKER) {
        if (!dReq.patientId) {
          throw new AppError('This request is not linked to a patient', 403);
        }
        await assertCaretakerPermission(u.id, dReq.patientId, 'assistDonorRequests');
        continue;
      }

      if (
        u.id === dReq.createdById ||
        u.id === dReq.patientId ||
        u.id === dReq.doctorId
      ) {
        continue;
      }

      if (
        u.role === UserRole.DOCTOR &&
        dReq.patientId &&
        (await prisma.patientDoctorRelationship.findUnique({
          where: { patientId_doctorId: { patientId: dReq.patientId, doctorId: u.id } },
          select: { status: true }
        }))?.status === RelationshipStatus.ACTIVE
      ) {
        continue;
      }

      throw new AppError('You are not authorised to coordinate this donor request', 403);
    }
    return users;
  }

  // Otherwise verify clinical/care relationships between pairs
  const hasDonor = users.some((u) => u.role === UserRole.DONOR);
  if (hasDonor) {
    throw new AppError(
      'Conversations with donors require a donorRequestId with donor consent',
      403
    );
  }

  // Verify care relationships around the patient
  const inferredPatient =
    patientId ||
    users.find((u) => u.role === UserRole.PATIENT)?.id ||
    (initiator.role === UserRole.PATIENT ? initiator.id : null);

  if (!inferredPatient) {
    throw new AppError('patientId is required for care coordination conversations', 400);
  }

  for (const u of users) {
    if (u.id === inferredPatient) continue;
    if (u.role === UserRole.DOCTOR) {
      const rel = await prisma.patientDoctorRelationship.findUnique({
        where: { patientId_doctorId: { patientId: inferredPatient, doctorId: u.id } }
      });
      if (!rel || rel.status !== RelationshipStatus.ACTIVE) {
        throw new AppError('Doctor does not have an active relationship with this patient', 403);
      }
    } else if (u.role === UserRole.CARETAKER) {
      const rel = await prisma.caretakerPatientRelationship.findUnique({
        where: { patientId_caretakerId: { patientId: inferredPatient, caretakerId: u.id } },
        include: { permissions: true }
      });
      if (!rel || rel.status !== RelationshipStatus.ACTIVE) {
        throw new AppError('Caretaker does not have an active link with this patient', 403);
      }
      const hasDoctorParticipant = users.some((other) => other.role === UserRole.DOCTOR);
      if (hasDoctorParticipant && !rel.permissions?.viewDoctorCommunication) {
        throw new AppError('Caretaker lacks permission to communicate with doctors for this patient', 403);
      }
    }
  }

  return users;
}

export async function createOrGetConversation(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const { participantIds, type, title, patientId, donorRequestId, donorContactRequestId } = req.body as {
    participantIds: string[];
    type?: ConversationType;
    title?: string;
    patientId?: string;
    donorRequestId?: string;
    donorContactRequestId?: string;
  };

  if (!Array.isArray(participantIds) || participantIds.length === 0) {
    throw new AppError('participantIds array is required', 400);
  }

  const users = await validateConversationParticipants(
    actor,
    participantIds,
    donorRequestId,
    donorContactRequestId,
    patientId
  );

  const allIds = users.map((u) => u.id).sort();

  // Check if an exact conversation with the same participants and donorRequestId already exists
  const candidates = await prisma.conversation.findMany({
    where: {
      donorRequestId: donorRequestId ?? null,
      donorContactRequestId: donorContactRequestId ?? null,
      participants: { some: { userId: actor.id } }
    },
    include: {
      participants: {
        include: { user: { select: { id: true, fullName: true, role: true } } }
      }
    }
  });

  const existing = candidates.find((c) => {
    const ids = c.participants.map((p) => p.userId).sort();
    return ids.length === allIds.length && ids.every((val, idx) => val === allIds[idx]);
  });

  if (existing) {
    res.json({ conversation: existing });
    return;
  }

  const convType: ConversationType =
    type ??
    (donorRequestId || donorContactRequestId
      ? ConversationType.DONOR_COORDINATION
      : users.length > 2
        ? ConversationType.CARE_TEAM
        : ConversationType.DIRECT);

  const conversation = await prisma.conversation.create({
    data: {
      type: convType,
      title: title ?? null,
      patientId: patientId ?? users.find((u) => u.role === UserRole.PATIENT)?.id ?? null,
      donorRequestId: donorRequestId ?? null,
      donorContactRequestId: donorContactRequestId ?? null,
      createdById: actor.id,
      participants: {
        create: users.map((u) => ({
          userId: u.id,
          roleInChat: u.role,
          lastReadAt: u.id === actor.id ? new Date() : null
        }))
      }
    },
    include: {
      participants: {
        include: { user: { select: { id: true, fullName: true, role: true, profileImageUrl: true } } }
      }
    }
  });

  res.status(201).json({ conversation });
}

export async function listConversations(req: Request, res: Response): Promise<void> {
  const userId = req.user!.id;

  const conversations = await prisma.conversation.findMany({
    where: {
      participants: { some: { userId } },
      OR: [
        { donorContactRequestId: null },
        {
          donorContactRequest: {
            status: DonorContactRequestStatus.ACCEPTED,
            donor: { donorProfile: { consentOrganContact: true } }
          }
        }
      ]
    },
    include: {
      participants: {
        include: {
          user: { select: { id: true, fullName: true, role: true, profileImageUrl: true } }
        }
      },
      messages: {
        orderBy: { createdAt: 'desc' },
        take: 1,
        include: { sender: { select: { id: true, fullName: true, role: true } } }
      },
      donorRequest: {
        select: { id: true, requestedBloodGroup: true, hospitalName: true, urgency: true, status: true }
      }
    },
    orderBy: { updatedAt: 'desc' }
  });

  const enriched = await Promise.all(
    conversations.map(async (conv) => {
      const me = conv.participants.find((p) => p.userId === userId);
      const unreadCount = await prisma.message.count({
        where: {
          conversationId: conv.id,
          senderId: { not: userId },
          ...(me?.lastReadAt ? { createdAt: { gt: me.lastReadAt } } : {})
        }
      });
      return { ...conv, unreadCount };
    })
  );

  res.json({ conversations: enriched });
}

async function assertDonorContactConversationActive(conversationId: string): Promise<void> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: {
      donorContactRequest: {
        select: {
          status: true,
          donor: { select: { donorProfile: { select: { consentOrganContact: true } } } }
        }
      }
    }
  });
  if (
    conversation?.donorContactRequest &&
    (conversation.donorContactRequest.status !== DonorContactRequestStatus.ACCEPTED ||
      !conversation.donorContactRequest.donor.donorProfile?.consentOrganContact)
  ) {
    throw new AppError('Donor contact consent is no longer active', 403);
  }
}

export async function getConversationMessages(req: Request, res: Response): Promise<void> {
  const userId = req.user!.id;
  const conversationId = String(req.params.id);

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId } }
  });
  if (!participant) {
    throw new AppError('You are not a participant in this conversation', 403);
  }
  await assertDonorContactConversationActive(conversationId);

  const messages = await prisma.message.findMany({
    where: { conversationId },
    include: {
      sender: { select: { id: true, fullName: true, role: true, profileImageUrl: true } }
    },
    orderBy: { createdAt: 'asc' }
  });

  await prisma.conversationParticipant.update({
    where: { id: participant.id },
    data: { lastReadAt: new Date() }
  });

  res.json({ messages });
}

export async function sendMessage(req: Request, res: Response): Promise<void> {
  const userId = req.user!.id;
  const conversationId = String(req.params.id);
  const content = String(req.body?.content ?? '').trim();

  if (!content) {
    throw new AppError('Message content cannot be empty', 400);
  }

  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId } }
  });
  if (!participant) {
    throw new AppError('You are not a participant in this conversation', 403);
  }
  await assertDonorContactConversationActive(conversationId);

  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: {
        conversationId,
        senderId: userId,
        content
      },
      include: {
        sender: { select: { id: true, fullName: true, role: true, profileImageUrl: true } }
      }
    });

    await tx.conversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() }
    });

    await tx.conversationParticipant.update({
      where: { id: participant.id },
      data: { lastReadAt: new Date() }
    });

    return created;
  });

  const others = await prisma.conversationParticipant.findMany({
    where: { conversationId, userId: { not: userId } }
  });

  const io = getIO();
  if (io) {
    io.to(`conversation:${conversationId}`).emit('message:new', message);
    for (const other of others) {
      io.to(`user:${other.userId}`).emit('message:new', message);
    }
  }

  for (const other of others) {
    await createNotification({
      userId: other.userId,
      type: 'NEW_MESSAGE',
      title: `New Message from ${req.user!.fullName}`,
      body: content.length > 90 ? `${content.slice(0, 90)}...` : content,
      entityType: 'Conversation',
      entityId: conversationId
    });
  }

  res.status(201).json({ message });
}

export async function getAvailableContacts(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const contacts: Array<{
    userId: string;
    fullName: string;
    role: UserRole;
    context: string;
    patientId?: string;
    donorRequestId?: string;
  }> = [];

  if (actor.role === UserRole.PATIENT) {
    const docs = await prisma.patientDoctorRelationship.findMany({
      where: { patientId: actor.id, status: RelationshipStatus.ACTIVE },
      include: {
        doctor: {
          select: {
            id: true,
            fullName: true,
            doctorProfile: { select: { specialization: true } }
          }
        }
      }
    });
    for (const d of docs) {
      contacts.push({
        userId: d.doctorId,
        fullName: `Dr. ${d.doctor.fullName}`,
        role: UserRole.DOCTOR,
        context: d.doctor.doctorProfile?.specialization ?? 'Doctor',
        patientId: actor.id
      });
    }

    const caretakers = await prisma.caretakerPatientRelationship.findMany({
      where: { patientId: actor.id, status: RelationshipStatus.ACTIVE },
      include: { caretaker: { select: { id: true, fullName: true } } }
    });
    for (const c of caretakers) {
      contacts.push({
        userId: c.caretakerId,
        fullName: c.caretaker.fullName,
        role: UserRole.CARETAKER,
        context: `Caretaker (${c.relationship})`,
        patientId: actor.id
      });
    }
  } else if (actor.role === UserRole.DOCTOR) {
    const patients = await prisma.patientDoctorRelationship.findMany({
      where: { doctorId: actor.id, status: RelationshipStatus.ACTIVE },
      include: {
        patient: {
          select: {
            id: true,
            fullName: true,
            patientCaretakers: {
              where: {
                status: RelationshipStatus.ACTIVE,
                permissions: { viewDoctorCommunication: true }
              },
              include: { caretaker: { select: { id: true, fullName: true } } }
            }
          }
        }
      }
    });
    for (const p of patients) {
      contacts.push({
        userId: p.patientId,
        fullName: p.patient.fullName,
        role: UserRole.PATIENT,
        context: 'Patient',
        patientId: p.patientId
      });
      for (const ct of p.patient.patientCaretakers) {
        contacts.push({
          userId: ct.caretakerId,
          fullName: ct.caretaker.fullName,
          role: UserRole.CARETAKER,
          context: `Caretaker for ${p.patient.fullName}`,
          patientId: p.patientId
        });
      }
    }

    const donorResponses = await prisma.donorResponse.findMany({
      where: {
        request: { OR: [{ doctorId: actor.id }, { createdById: actor.id }] },
        OR: [{ consentToShareContact: true }, { status: DonorResponseStatus.ACCEPTED }]
      },
      include: {
        donor: { select: { id: true, fullName: true } },
        request: { select: { id: true, hospitalName: true } }
      }
    });
    for (const dr of donorResponses) {
      contacts.push({
        userId: dr.donorId,
        fullName: dr.donor.fullName,
        role: UserRole.DONOR,
        context: `Consenting Donor (${dr.request.hospitalName})`,
        donorRequestId: dr.requestId
      });
    }
  } else if (actor.role === UserRole.CARETAKER) {
    const links = await prisma.caretakerPatientRelationship.findMany({
      where: { caretakerId: actor.id, status: RelationshipStatus.ACTIVE },
      include: {
        permissions: true,
        patient: {
          select: {
            id: true,
            fullName: true,
            patientDoctors: {
              where: { status: RelationshipStatus.ACTIVE },
              include: {
                doctor: {
                  select: {
                    id: true,
                    fullName: true,
                    doctorProfile: { select: { specialization: true } }
                  }
                }
              }
            }
          }
        }
      }
    });
    for (const l of links) {
      contacts.push({
        userId: l.patientId,
        fullName: l.patient.fullName,
        role: UserRole.PATIENT,
        context: `Linked Patient (${l.relationship})`,
        patientId: l.patientId
      });
      if (l.permissions?.viewDoctorCommunication) {
        for (const doc of l.patient.patientDoctors) {
          contacts.push({
            userId: doc.doctorId,
            fullName: `Dr. ${doc.doctor.fullName}`,
            role: UserRole.DOCTOR,
            context: `Doctor for ${l.patient.fullName}`,
            patientId: l.patientId
          });
        }
      }
    }
  } else if (actor.role === UserRole.DONOR) {
    const responses = await prisma.donorResponse.findMany({
      where: { donorId: actor.id },
      include: {
        request: {
          include: {
            createdBy: { select: { id: true, fullName: true, role: true } }
          }
        }
      }
    });
    for (const r of responses) {
      contacts.push({
        userId: r.request.createdById,
        fullName: r.request.createdBy.fullName,
        role: r.request.createdBy.role,
        context: `Request at ${r.request.hospitalName}`,
        donorRequestId: r.requestId
      });
    }
  }

  res.json({ contacts });
}
