import { Request, Response } from 'express';
import {
  BloodGroup,
  ContactMethod,
  DonationType,
  DonorContactRequestStatus,
  DonorRequestStatus,
  DonorResponseStatus,
  RelationshipStatus,
  UserRole
} from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { findMatchingDonors } from '../services/donorMatchingService.js';
import { assertCaretakerPermission, getActiveCaretakersForPatient } from '../services/caretakerAccessService.js';
import { createNotification } from '../services/notificationService.js';
import { formatBloodGroup } from '../utils/bloodCompatibility.js';
import { logAudit } from '../utils/audit.js';

export async function searchDonors(req: Request, res: Response): Promise<void> {
  const bloodGroup = req.query.bloodGroup as BloodGroup | undefined;
  const city = typeof req.query.city === 'string' ? req.query.city : undefined;
  const lat = req.query.latitude ? Number(req.query.latitude) : null;
  const lon = req.query.longitude ? Number(req.query.longitude) : null;

  if (!bloodGroup || !Object.values(BloodGroup).includes(bloodGroup)) {
    throw new AppError('Valid bloodGroup query parameter is required', 400);
  }

  const donors = await findMatchingDonors({
    bloodGroup,
    city,
    latitude: lat,
    longitude: lon,
    onlyAvailable: req.query.includeUnavailable !== 'true'
  });

  res.json({
    donors: donors.map((donor) => ({
      bloodGroup: donor.bloodGroup,
      donationType: donor.donationType,
      city: donor.city,
      distanceKm: donor.distanceKm,
      contactPreview: donor.contactPreview
    }))
  });
}

export async function searchOrganPledges(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.PATIENT) {
    throw new AppError('Organ pledge discovery is available to patients and doctors only', 403);
  }
  if (actor.role === UserRole.DOCTOR) {
    const doctor = await prisma.doctorProfile.findUnique({
      where: { userId: actor.id },
      select: { isVerified: true }
    });
    if (!doctor?.isVerified) {
      throw new AppError('Only verified doctors can discover organ pledges', 403);
    }
  }
  const profiles = await prisma.donorProfile.findMany({
    where: {
      consentOrganInterest: true,
      consentOrganVisibility: true,
      isAvailable: true,
      organPreferences: { isEmpty: false },
      user: { isActive: true }
    },
    select: {
      userId: true,
      organPreferences: true,
      consentOrganContact: true,
      preferredContact: true,
      allowPhoneSharing: true,
      location: { select: { city: true } }
    }
  });

  if (actor.role === UserRole.PATIENT) {
    const counts = profiles.flatMap((profile) => profile.organPreferences).reduce<Record<string, number>>(
      (result, category) => {
        result[category] = (result[category] ?? 0) + 1;
        return result;
      },
      {}
    );
    res.json({
      pledges: Object.entries(counts).map(([category, count]) => ({ category, count })),
      notice: 'Counts describe registered interest only, not medical eligibility or compatibility.'
    });
    return;
  }

  res.json({
    pledges: profiles.map((profile, index) => ({
      donorRef: profile.userId,
      displayLabel: `Consenting donor ${index + 1}`,
      categories: profile.organPreferences,
      city: profile.location?.city ?? null,
      contactAllowed: profile.consentOrganContact,
      preferredContact: profile.consentOrganContact ? profile.preferredContact : null,
      phoneMayBeShared:
        profile.consentOrganContact &&
        profile.preferredContact === ContactMethod.PHONE &&
        profile.allowPhoneSharing
    })),
    notice: 'Pledge categories are not medical eligibility or compatibility determinations.'
  });
}

export async function createOrganContactRequest(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const { donorId, reason } = req.body as { donorId: string; reason: string };
  const doctor = await prisma.doctorProfile.findUnique({
    where: { userId: actor.id },
    select: { isVerified: true }
  });
  if (!doctor?.isVerified) {
    throw new AppError('Only verified doctors can request donor contact', 403);
  }
  const donor = await prisma.donorProfile.findFirst({
    where: {
      userId: donorId,
      isAvailable: true,
      consentOrganInterest: true,
      consentOrganVisibility: true,
      consentOrganContact: true,
      organPreferences: { isEmpty: false },
      user: { isActive: true }
    },
    select: { userId: true }
  });
  if (!donor) {
    throw new AppError('This donor is not currently discoverable or has not consented to contact', 404);
  }
  const pendingRequest = await prisma.donorContactRequest.findFirst({
    where: { donorId, requesterId: actor.id, status: DonorContactRequestStatus.PENDING }
  });
  if (pendingRequest) {
    throw new AppError('A contact request is already pending for this donor', 409);
  }
  const requestRecord = await prisma.donorContactRequest.create({
    data: { donorId, requesterId: actor.id, reason }
  });
  await createNotification({
    userId: donorId,
    type: 'ORGAN_CONTACT_REQUEST',
    title: 'Doctor Contact Request',
    body: `Dr. ${actor.fullName} requested contact regarding your organ donation interest.`,
    entityType: 'DonorContactRequest',
    entityId: requestRecord.id
  });
  await logAudit({
    actorId: actor.id,
    action: 'ORGAN_DONOR_CONTACT_REQUESTED',
    resourceType: 'DonorContactRequest',
    resourceId: requestRecord.id,
    ipAddress: req.ip
  });
  res.status(201).json({ request: requestRecord });
}

export async function listOrganContactRequests(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.DONOR) {
    throw new AppError('Only doctors and donors can view organ contact requests', 403);
  }
  const records = await prisma.donorContactRequest.findMany({
    where: actor.role === UserRole.DONOR ? { donorId: actor.id } : { requesterId: actor.id },
    include: {
      requester: { select: { id: true, fullName: true, role: true } },
      donor: {
        select: {
          id: true,
          fullName: true,
          phone: true,
          email: true,
          donorProfile: {
            select: {
              consentOrganContact: true,
              preferredContact: true,
              allowPhoneSharing: true
            }
          }
        }
      }
    },
    orderBy: { createdAt: 'desc' }
  });
  const requests = records.map((record) => {
    if (actor.role === UserRole.DONOR) {
      return {
        ...record,
        donor: { id: actor.id },
        requester: record.requester
      };
    }
    const contactAllowed =
      record.status === DonorContactRequestStatus.ACCEPTED &&
      record.donor.donorProfile?.consentOrganContact === true;
    return {
      ...record,
      donor: {
        id: contactAllowed ? record.donor.id : '',
        fullName: contactAllowed ? record.donor.fullName : 'Donor (identity protected)',
        phone:
          contactAllowed &&
          record.donor.donorProfile?.preferredContact === ContactMethod.PHONE &&
          record.donor.donorProfile?.allowPhoneSharing
            ? record.donor.phone
            : null,
        email:
          contactAllowed && record.donor.donorProfile?.preferredContact === ContactMethod.EMAIL
            ? record.donor.email
            : null
      }
    };
  });
  res.json({ requests });
}

export async function respondToOrganContactRequest(req: Request, res: Response): Promise<void> {
  const donorId = req.user!.id;
  const requestId = String(req.params.id);
  const { action, message } = req.body as { action: 'ACCEPT' | 'REJECT'; message?: string | null };
  const existing = await prisma.donorContactRequest.findUnique({ where: { id: requestId } });
  if (!existing || existing.donorId !== donorId) {
    throw new AppError('Organ contact request not found', 404);
  }
  if (existing.status !== DonorContactRequestStatus.PENDING) {
    throw new AppError('Only pending contact requests can be answered', 400);
  }
  const status =
    action === 'ACCEPT'
      ? DonorContactRequestStatus.ACCEPTED
      : DonorContactRequestStatus.REJECTED;
  const updated = await prisma.donorContactRequest.update({
    where: { id: requestId },
    data: { status, message: message ?? null, respondedAt: new Date() }
  });
  await createNotification({
    userId: existing.requesterId,
    type: `ORGAN_CONTACT_${status}`,
    title: `Organ Contact Request ${status.toLowerCase()}`,
    body: `The donor ${status.toLowerCase()} your contact request.`,
    entityType: 'DonorContactRequest',
    entityId: requestId
  });
  await logAudit({
    actorId: donorId,
    action: `ORGAN_DONOR_CONTACT_${status}`,
    resourceType: 'DonorContactRequest',
    resourceId: requestId,
    ipAddress: req.ip
  });
  res.json({ request: updated });
}

export async function updateOrganContactRequestStatus(req: Request, res: Response): Promise<void> {
  const requesterId = req.user!.id;
  const requestId = String(req.params.id);
  const { action } = req.body as { action: 'WITHDRAW' | 'COMPLETE' };
  const existing = await prisma.donorContactRequest.findUnique({ where: { id: requestId } });
  if (!existing || existing.requesterId !== requesterId) {
    throw new AppError('Organ contact request not found', 404);
  }
  const expectedStatus =
    action === 'WITHDRAW'
      ? DonorContactRequestStatus.PENDING
      : DonorContactRequestStatus.ACCEPTED;
  if (existing.status !== expectedStatus) {
    throw new AppError(
      `Cannot ${action.toLowerCase()} an organ contact request from ${existing.status.toLowerCase()} status`,
      400
    );
  }
  const status =
    action === 'WITHDRAW'
      ? DonorContactRequestStatus.WITHDRAWN
      : DonorContactRequestStatus.COMPLETED;
  const updated = await prisma.donorContactRequest.update({
    where: { id: requestId },
    data: { status }
  });
  await createNotification({
    userId: existing.donorId,
    type: `ORGAN_CONTACT_${status}`,
    title: `Organ contact request ${status.toLowerCase()}`,
    body:
      action === 'WITHDRAW'
        ? 'The doctor withdrew the contact request.'
        : 'The doctor completed the contact request.',
    entityType: 'DonorContactRequest',
    entityId: requestId
  });
  await logAudit({
    actorId: requesterId,
    action: `ORGAN_DONOR_CONTACT_${status}`,
    resourceType: 'DonorContactRequest',
    resourceId: requestId,
    ipAddress: req.ip
  });
  res.json({ request: updated });
}

export async function createDonorRequest(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const body = req.body;

  if (actor.role === UserRole.DONOR) {
    throw new AppError('Donors cannot initiate blood requests from donor mode', 403);
  }

  let patientId: string | null = body.patientId ?? null;
  let doctorId: string | null = null;

  if (actor.role === UserRole.PATIENT) {
    patientId = actor.id;
  } else if (actor.role === UserRole.DOCTOR) {
    doctorId = actor.id;
  } else if (actor.role === UserRole.CARETAKER) {
    if (!patientId) {
      throw new AppError('Caretaker must specify patientId when creating a donor request', 400);
    }
    await assertCaretakerPermission(actor.id, patientId, 'assistDonorRequests');
  }

  // Prevent duplicate active urgent request by same actor for same hospital & blood group in last 10 mins
  const recentDuplicate = await prisma.donorRequest.findFirst({
    where: {
      createdById: actor.id,
      requestedBloodGroup: body.requestedBloodGroup,
      hospitalName: body.hospitalName,
      status: {
        in: [DonorRequestStatus.PENDING, DonorRequestStatus.NOTIFYING, DonorRequestStatus.RESPONDED]
      },
      createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) }
    }
  });
  if (recentDuplicate) {
    throw new AppError('A similar active donor request was already submitted recently', 409);
  }

  let matchedDonors: Array<{ donorId: string }> = [];
  if (body.isOrganInterestInquiry) {
    const organProfiles = await prisma.donorProfile.findMany({
      where: {
        isAvailable: true,
        consentOrganInterest: true,
        consentOrganVisibility: true,
        organPreferences: body.requestedDonationCategory
          ? { has: body.requestedDonationCategory }
          : { isEmpty: false },
        user: { isActive: true }
      },
      select: { userId: true }
    });
    matchedDonors = organProfiles.map((profile) => ({ donorId: profile.userId }));
  } else {
    matchedDonors = await findMatchingDonors({
      bloodGroup: body.requestedBloodGroup,
      city: body.city,
      latitude: body.latitude ?? null,
      longitude: body.longitude ?? null,
      onlyAvailable: true
    });
  }

  const expiresAt = new Date(Date.now() + (body.expiresInHours ?? 48) * 60 * 60 * 1000);

  const createdRequest = await prisma.$transaction(async (tx) => {
    const request = await tx.donorRequest.create({
      data: {
        patientId,
        doctorId,
        createdById: actor.id,
        requestedBloodGroup: body.requestedBloodGroup,
        unitsNeeded: body.unitsNeeded,
        hospitalName: body.hospitalName,
        hospitalAddress: body.hospitalAddress ?? null,
        city: body.city ?? null,
        latitude: body.latitude ?? null,
        longitude: body.longitude ?? null,
        urgency: body.urgency,
        neededBy: body.neededBy ? new Date(body.neededBy) : null,
        clinicalNotes: body.clinicalNotes ?? null,
        isOrganInterestInquiry: body.isOrganInterestInquiry,
        requestedDonationCategory: body.requestedDonationCategory ?? null,
        requestInformation: body.requestInformation ?? null,
        doctorContact: body.doctorContact ?? null,
        status: matchedDonors.length > 0 ? DonorRequestStatus.NOTIFYING : DonorRequestStatus.PENDING,
        expiresAt
      }
    });

    if (matchedDonors.length > 0) {
      await tx.donorResponse.createMany({
        data: matchedDonors.map((d) => ({
          requestId: request.id,
          donorId: d.donorId,
          status: DonorResponseStatus.NOTIFIED
        }))
      });
    }

    return request;
  });

  const bgLabel = formatBloodGroup(body.requestedBloodGroup);
  for (const donor of matchedDonors) {
    await createNotification({
      userId: donor.donorId,
      type: body.urgency === 'CRITICAL' || body.urgency === 'URGENT' ? 'URGENT_DONOR_REQUEST' : 'DONOR_REQUEST',
      title: body.isOrganInterestInquiry
        ? `${body.urgency} Organ Donation Awareness Need (${body.requestedDonationCategory ?? 'Organ'})`
        : `${body.urgency} Blood Request (${bgLabel})`,
      body: body.isOrganInterestInquiry
        ? `${actor.fullName} submitted an organ donation awareness need at ${body.hospitalName}. This is not a compatibility or availability determination.`
        : `${actor.role === UserRole.DOCTOR ? `Dr. ${actor.fullName}` : actor.fullName} requested ${body.unitsNeeded} unit(s) of ${bgLabel} at ${body.hospitalName}.`,
      entityType: 'DonorRequest',
      entityId: createdRequest.id,
      dedupeKey: `donor-req:${createdRequest.id}:${donor.donorId}`
    });
  }

  if (patientId && patientId !== actor.id) {
    await createNotification({
      userId: patientId,
      type: 'DONOR_REQUEST_CREATED',
      title: `Donor Request Created (${bgLabel})`,
      body: `A ${body.urgency.toLowerCase()} blood request at ${body.hospitalName} notified ${matchedDonors.length} compatible donor(s).`,
      entityType: 'DonorRequest',
      entityId: createdRequest.id
    });

    const caretakers = await getActiveCaretakersForPatient(patientId, 'assistDonorRequests');
    for (const ct of caretakers) {
      if (ct.caretakerId !== actor.id) {
        await createNotification({
          userId: ct.caretakerId,
          type: 'CARETAKER_DONOR_REQUEST',
          title: `Donor Request Update (${bgLabel})`,
          body: `Notified ${matchedDonors.length} compatible donor(s) for ${body.hospitalName}.`,
          entityType: 'DonorRequest',
          entityId: createdRequest.id
        });
      }
    }
  }

  await logAudit({
    actorId: actor.id,
    action: 'DONOR_REQUEST_CREATED',
    resourceType: 'DonorRequest',
    resourceId: createdRequest.id,
    metadata: {
      bloodGroup: body.requestedBloodGroup,
      urgency: body.urgency,
      matchedCount: matchedDonors.length
    },
    ipAddress: req.ip
  });

  res.status(201).json({
    donorRequest: createdRequest,
    matchedDonorsCount: matchedDonors.length
  });
}

export async function listDonorRequests(req: Request, res: Response): Promise<void> {
  const actor = req.user!;

  let where: Record<string, unknown>;
  if (actor.role === UserRole.DONOR) {
    where = {
      responses: { some: { donorId: actor.id } }
    };
  } else if (actor.role === UserRole.DOCTOR) {
    where = {
      OR: [{ doctorId: actor.id }, { createdById: actor.id }]
    };
  } else if (actor.role === UserRole.PATIENT) {
    where = {
      OR: [{ patientId: actor.id }, { createdById: actor.id }]
    };
  } else if (actor.role === UserRole.CARETAKER) {
    const links = await prisma.caretakerPatientRelationship.findMany({
      where: {
        caretakerId: actor.id,
        status: RelationshipStatus.ACTIVE,
        permissions: { assistDonorRequests: true }
      },
      select: { patientId: true }
    });
    const allowedPatientIds = links.map((l) => l.patientId);
    where = {
      OR: [{ createdById: actor.id }, { patientId: { in: allowedPatientIds } }]
    };
  } else {
    where = {};
  }

  const requests = await prisma.donorRequest.findMany({
    where,
    include: {
      createdBy: { select: { id: true, fullName: true, role: true } },
      doctor: {
        select: {
          id: true,
          fullName: true,
          doctorProfile: { select: { hospitalName: true, specialization: true, isVerified: true } }
        }
      },
      patient: { select: { id: true, fullName: true } },
      responses: {
        include: {
          donor: {
            select: {
              id: true,
              fullName: true,
              phone: true,
              email: true,
              donorProfile: {
                select: {
                  bloodGroup: true,
                  preferredContact: true,
                  allowPhoneSharing: true,
                  location: { select: { city: true, state: true } }
                }
              }
            }
          }
        }
      }
    },
    orderBy: [{ urgency: 'desc' }, { createdAt: 'desc' }]
  });

  // Enforce donor phone/email privacy based on consent!
  const sanitized = requests.map((reqItem) => ({
    ...reqItem,
    responses: reqItem.responses
      .filter((resp) => (actor.role === UserRole.DONOR ? resp.donorId === actor.id : true))
      .map((resp) => {
        const canSeeContact =
          resp.donorId === actor.id ||
          (resp.consentToShareContact &&
            (resp.status === DonorResponseStatus.ACCEPTED ||
              resp.status === DonorResponseStatus.CONTACTED ||
              resp.status === DonorResponseStatus.COMPLETED));
        return {
          ...resp,
          donor: {
            id: canSeeContact ? resp.donor.id : '',
            fullName: canSeeContact ? resp.donor.fullName : 'Donor (identity protected)',
            bloodGroup: resp.donor.donorProfile?.bloodGroup,
            preferredContact: resp.donor.donorProfile?.preferredContact,
            city: resp.donor.donorProfile?.location?.city ?? null,
            // Only reveal phone/email when donor explicitly consented
            phone:
              canSeeContact &&
              resp.donor.donorProfile?.preferredContact === ContactMethod.PHONE &&
              resp.donor.donorProfile?.allowPhoneSharing
                ? resp.donor.phone
                : null,
            email:
              canSeeContact && resp.donor.donorProfile?.preferredContact === ContactMethod.EMAIL
                ? resp.donor.email
                : null
          }
        };
      })
  }));

  res.json({ requests: sanitized });
}

export async function respondToDonorRequest(req: Request, res: Response): Promise<void> {
  const donorId = req.user!.id;
  const requestId = String(req.params.id);
  const { status, consentToShareContact, message } = req.body;

  const request = await prisma.donorRequest.findUnique({
    where: { id: requestId },
    include: { createdBy: { select: { id: true, fullName: true } } }
  });
  if (!request) {
    throw new AppError('Donor request not found', 404);
  }
  if (
    request.status === DonorRequestStatus.CANCELLED ||
    request.status === DonorRequestStatus.EXPIRED ||
    request.status === DonorRequestStatus.FULFILLED
  ) {
    throw new AppError(`Cannot respond to a ${request.status.toLowerCase()} donor request`, 400);
  }

  const response = await prisma.$transaction(async (tx) => {
    const upserted = await tx.donorResponse.upsert({
      where: { requestId_donorId: { requestId, donorId } },
      create: {
        requestId,
        donorId,
        status,
        consentToShareContact: Boolean(consentToShareContact),
        message: message ?? null,
        respondedAt: new Date()
      },
      update: {
        status,
        consentToShareContact: Boolean(consentToShareContact),
        message: message ?? null,
        respondedAt: new Date()
      }
    });

    if (status === DonorResponseStatus.ACCEPTED) {
      await tx.donorRequest.update({
        where: { id: requestId },
        data: { status: DonorRequestStatus.ACCEPTED }
      });
    } else if (
      request.status === DonorRequestStatus.PENDING ||
      request.status === DonorRequestStatus.NOTIFYING
    ) {
      await tx.donorRequest.update({
        where: { id: requestId },
        data: { status: DonorRequestStatus.RESPONDED }
      });
    }

    return upserted;
  });

  await createNotification({
    userId: request.createdById,
    type: 'DONOR_RESPONSE_RECEIVED',
    title: `Donor Responded (${status})`,
    body: `${req.user!.fullName} responded "${status}" to your blood request at ${request.hospitalName}.`,
    entityType: 'DonorRequest',
    entityId: requestId
  });

  if (request.patientId && request.patientId !== request.createdById) {
    await createNotification({
      userId: request.patientId,
      type: 'DONOR_RESPONSE_RECEIVED',
      title: `Donor Update (${status})`,
      body: `A compatible donor responded "${status}" for ${request.hospitalName}.`,
      entityType: 'DonorRequest',
      entityId: requestId
    });

    const caretakers = await getActiveCaretakersForPatient(request.patientId, 'assistDonorRequests');
    for (const ct of caretakers) {
      await createNotification({
        userId: ct.caretakerId,
        type: 'CARETAKER_DONOR_RESPONSE',
        title: `Donor Update (${status})`,
        body: `A compatible donor responded "${status}" for ${request.hospitalName}.`,
        entityType: 'DonorRequest',
        entityId: requestId
      });
    }
  }

  await logAudit({
    actorId: donorId,
    action: `DONOR_RESPONSE_${status}`,
    resourceType: 'DonorRequest',
    resourceId: requestId,
    metadata: { consentToShareContact },
    ipAddress: req.ip
  });

  res.json({ response });
}

export async function withdrawDonorResponse(req: Request, res: Response): Promise<void> {
  const donorId = req.user!.id;
  const requestId = String(req.params.id);
  const request = await prisma.donorRequest.findUnique({ where: { id: requestId } });
  if (!request) throw new AppError('Donor request not found', 404);
  if (
    request.status === DonorRequestStatus.CANCELLED ||
    request.status === DonorRequestStatus.EXPIRED ||
    request.status === DonorRequestStatus.FULFILLED ||
    request.status === DonorRequestStatus.CONTACTED
  ) {
    throw new AppError('This donor response is no longer eligible for withdrawal', 400);
  }

  const existing = await prisma.donorResponse.findUnique({
    where: { requestId_donorId: { requestId, donorId } }
  });
  if (!existing) throw new AppError('Donor response not found', 404);
  if (
    existing.status === DonorResponseStatus.CONTACTED ||
    existing.status === DonorResponseStatus.COMPLETED ||
    existing.status === DonorResponseStatus.ACCEPTED
  ) {
    throw new AppError('Accepted or completed responses cannot be withdrawn', 400);
  }

  const withdrawn = await prisma.donorResponse.update({
    where: { requestId_donorId: { requestId, donorId } },
    data: {
      status: DonorResponseStatus.WITHDRAWN,
      consentToShareContact: false,
      respondedAt: new Date()
    }
  });

  await createNotification({
    userId: request.createdById,
    type: 'DONOR_RESPONSE_WITHDRAWN',
    title: 'Donor Response Withdrawn',
    body: 'A compatible donor withdrew their pending response.',
    entityType: 'DonorRequest',
    entityId: requestId
  });
  await logAudit({
    actorId: donorId,
    action: 'DONOR_RESPONSE_WITHDRAWN',
    resourceType: 'DonorRequest',
    resourceId: requestId,
    ipAddress: req.ip
  });
  res.json({ response: withdrawn });
}

export async function cancelDonorRequest(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const requestId = String(req.params.id);
  const existing = await prisma.donorRequest.findUnique({ where: { id: requestId } });
  if (!existing) throw new AppError('Donor request not found', 404);

  const isCreator = existing.createdById === actor.id;
  const isAssignedDoctor = actor.role === UserRole.DOCTOR && existing.doctorId === actor.id;
  const isPatient = actor.role === UserRole.PATIENT && existing.patientId === actor.id;
  const isCaretakerCreator = actor.role === UserRole.CARETAKER && isCreator;
  if (!isCreator && !isAssignedDoctor && !isPatient && !isCaretakerCreator) {
    throw new AppError('Not authorised to cancel this donor request', 403);
  }
  if (
    existing.status === DonorRequestStatus.CANCELLED ||
    existing.status === DonorRequestStatus.FULFILLED ||
    existing.status === DonorRequestStatus.EXPIRED
  ) {
    throw new AppError('This donor request is already finalised', 400);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const request = await tx.donorRequest.update({
      where: { id: requestId },
      data: { status: DonorRequestStatus.CANCELLED }
    });
    await tx.donorResponse.updateMany({
      where: {
        requestId,
        status: { in: [DonorResponseStatus.NOTIFIED, DonorResponseStatus.LATER] }
      },
      data: { status: DonorResponseStatus.WITHDRAWN }
    });
    return request;
  });

  await logAudit({
    actorId: actor.id,
    action: 'DONOR_REQUEST_CANCELLED',
    resourceType: 'DonorRequest',
    resourceId: requestId,
    ipAddress: req.ip
  });
  res.json({ request: updated });
}

export async function updateDonorRequestStatus(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const requestId = String(req.params.id);
  const { status, donorId, unitsDonated, notes } = req.body as {
    status: DonorRequestStatus;
    donorId?: string;
    unitsDonated?: number;
    notes?: string;
  };

  const existing = await prisma.donorRequest.findUnique({ where: { id: requestId } });
  if (!existing) {
    throw new AppError('Donor request not found', 404);
  }

  const isCreator = existing.createdById === actor.id;
  const isAssignedDoctor = actor.role === UserRole.DOCTOR && existing.doctorId === actor.id;
  const isPatient = actor.role === UserRole.PATIENT && existing.patientId === actor.id;
  if (!isCreator && !isAssignedDoctor && !isPatient) {
    throw new AppError('Not authorised to update this donor request', 403);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const reqUpdated = await tx.donorRequest.update({
      where: { id: requestId },
      data: { status }
    });

    if (status === DonorRequestStatus.CONTACTED && donorId) {
      await tx.donorResponse.updateMany({
        where: { requestId, donorId },
        data: { status: DonorResponseStatus.CONTACTED }
      });
    }

    if (status === DonorRequestStatus.FULFILLED && donorId) {
      await tx.donorResponse.updateMany({
        where: { requestId, donorId },
        data: { status: DonorResponseStatus.COMPLETED }
      });
      await tx.donationHistory.create({
        data: {
          donorId,
          requestId,
          donationType: DonationType.BLOOD,
          bloodGroup: existing.requestedBloodGroup,
          units: unitsDonated ?? existing.unitsNeeded,
          hospitalName: existing.hospitalName,
          verifiedByDoctorId: actor.role === UserRole.DOCTOR ? actor.id : null,
          notes: notes ?? null
        }
      });
      await tx.donorProfile.update({
        where: { userId: donorId },
        data: { lastDonationDate: new Date() }
      });
    }

    return reqUpdated;
  });

  await logAudit({
    actorId: actor.id,
    action: `DONOR_REQUEST_${status}`,
    resourceType: 'DonorRequest',
    resourceId: requestId,
    ipAddress: req.ip
  });

  res.json({ donorRequest: updated });
}

export async function getDonorHistory(req: Request, res: Response): Promise<void> {
  const donorId = req.user!.id;
  const history = await prisma.donationHistory.findMany({
    where: { donorId },
    include: {
      verifiedByDoctor: { select: { id: true, fullName: true } }
    },
    orderBy: { donatedAt: 'desc' }
  });
  res.json({ history });
}

export async function addDonationHistoryEntry(req: Request, res: Response): Promise<void> {
  const donorId = req.user!.id;
  const { donationType, bloodGroup, units, hospitalName, donatedAt, notes } = req.body;

  const entry = await prisma.$transaction(async (tx) => {
    const created = await tx.donationHistory.create({
      data: {
        donorId,
        donationType: donationType ?? DonationType.BLOOD,
        bloodGroup,
        units: Number(units ?? 1),
        hospitalName,
        donatedAt: donatedAt ? new Date(donatedAt) : new Date(),
        notes: notes ?? null
      }
    });

    await tx.donorProfile.update({
      where: { userId: donorId },
      data: { lastDonationDate: created.donatedAt }
    });
    return created;
  });

  res.status(201).json({ entry });
}
