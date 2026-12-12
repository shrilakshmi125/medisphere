import { Request, Response } from 'express';
import {
  BloodGroup,
  ContactMethod,
  DonationType,
  DonorContactRequestStatus,
  DonorRequestStatus,
  DonorResponseStatus,
  OrganPledgeStatus,
  RelationshipStatus,
  UserRole,
  VerificationStatus
} from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { findMatchingDonors } from '../services/donorMatchingService.js';
import { assertCaretakerPermission, getActiveCaretakersForPatient } from '../services/caretakerAccessService.js';
import { createNotification } from '../services/notificationService.js';
import { notifyDonorRequestParties } from '../services/donorRequestNotificationService.js';
import { formatBloodGroup } from '../utils/bloodCompatibility.js';
import { logAudit } from '../utils/audit.js';

async function isActiveDoctorForPatient(doctorId: string, patientId: string): Promise<boolean> {
  const relationship = await prisma.patientDoctorRelationship.findUnique({
    where: { patientId_doctorId: { patientId, doctorId } },
    select: { status: true }
  });
  return relationship?.status === RelationshipStatus.ACTIVE;
}

function getOrganCategoryAliases(category: string): string[] {
  const normalized = category.trim().toLowerCase();
  const aliasGroups: string[][] = [
    ['kidney', 'kidneys'],
    ['cornea', 'corneas'],
    ['lung', 'lungs'],
    ['liver'],
    ['heart'],
    ['tissue'],
    ['other']
  ];
  for (const group of aliasGroups) {
    if (group.includes(normalized)) {
      return group;
    }
  }
  return [normalized];
}

function organPreferencesMatchCategory(preferences: string[], category: string): boolean {
  const aliases = getOrganCategoryAliases(category);
  return preferences.some((pref) => aliases.includes(pref.trim().toLowerCase()));
}

async function assertVerifiedDoctor(userId: string): Promise<boolean> {
  const doctor = await prisma.doctorProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      isVerified: true,
      registrationNumber: true,
      verification: { select: { status: true } }
    }
  });
  const verified =
    Boolean(doctor?.isVerified) ||
    doctor?.verification?.status === VerificationStatus.VERIFIED;

  if (!verified) {
    if (env.demoDoctorPledgeAccess && !env.isProd) return true;
    throw new AppError(
      'Official medical verification is required to view donor organ pledge records.',
      403,
      {
        code: 'DOCTOR_VERIFICATION_REQUIRED',
        verificationStatus: doctor?.verification?.status ?? VerificationStatus.PENDING,
        registrationNumber: doctor?.registrationNumber ?? null
      }
    );
  }

  // Keep DoctorProfile.isVerified synchronized if DoctorVerification was marked VERIFIED
  if (doctor && !doctor.isVerified && doctor.verification?.status === VerificationStatus.VERIFIED) {
    await prisma.doctorProfile.update({
      where: { id: doctor.id },
      data: { isVerified: true }
    });
  }
  return false;
}

export async function getOrganPledge(req: Request, res: Response): Promise<void> {
  const donorId = req.user!.id;
  const pledge = await prisma.organPledge.findUnique({
    where: { donorId },
    include: {
      events: {
        orderBy: { createdAt: 'desc' },
        take: 25
      }
    }
  });
  res.json({ pledge });
}

export async function updateOrganPledge(req: Request, res: Response): Promise<void> {
  const donorId = req.user!.id;
  const {
    categories,
    consentVisibility,
    consentContact,
    preferredContact,
    allowPhoneSharing
  } = req.body as {
    categories: string[];
    consentVisibility: boolean;
    consentContact: boolean;
    preferredContact: ContactMethod;
    allowPhoneSharing: boolean;
  };

  const normalizedCategories = [...new Set(categories.map((category) => category.trim()))];
  if (normalizedCategories.length === 0) {
    throw new AppError('At least one organ category is required', 400);
  }
  if (consentContact && !consentVisibility) {
    throw new AppError('Contact consent requires pledge visibility consent', 400);
  }

  const existing = await prisma.organPledge.findUnique({ where: { donorId } });
  const affectedContactRequests = !consentVisibility || !consentContact
    ? await prisma.donorContactRequest.findMany({
        where: {
          donorId,
          status: {
            in: [DonorContactRequestStatus.PENDING, DonorContactRequestStatus.ACCEPTED]
          }
        },
        select: { id: true, requesterId: true }
      })
    : [];
  const pledge = await prisma.$transaction(async (tx) => {
    const updated = await tx.organPledge.upsert({
      where: { donorId },
      create: {
        donorId,
        status: OrganPledgeStatus.ACTIVE,
        categories: normalizedCategories,
        consentVisibility,
        consentContact,
        preferredContact,
        allowPhoneSharing:
          preferredContact === ContactMethod.PHONE && allowPhoneSharing
      },
      update: {
        status: OrganPledgeStatus.ACTIVE,
        categories: normalizedCategories,
        consentVisibility,
        consentContact,
        preferredContact,
        allowPhoneSharing:
          preferredContact === ContactMethod.PHONE && allowPhoneSharing,
        withdrawnAt: null
      }
    });

    await tx.donorProfile.update({
      where: { userId: donorId },
      data: {
        consentOrganInterest: true,
        consentOrganVisibility: consentVisibility,
        consentOrganContact: consentContact,
        organPreferences: normalizedCategories,
        preferredContact,
        allowPhoneSharing:
          preferredContact === ContactMethod.PHONE && allowPhoneSharing,
        donationType: {
          set: DonationType.BOTH
        }
      }
    });

    await tx.organPledgeEvent.create({
      data: {
        pledgeId: updated.id,
        actorId: donorId,
        action: existing ? 'UPDATED' : 'CREATED',
        details: {
          categories: normalizedCategories,
          consentVisibility,
          consentContact
        }
      }
    });

    if (affectedContactRequests.length > 0) {
      await tx.donorContactRequest.updateMany({
        where: {
          id: { in: affectedContactRequests.map((request) => request.id) },
          status: {
            in: [DonorContactRequestStatus.PENDING, DonorContactRequestStatus.ACCEPTED]
          }
        },
        data: { status: DonorContactRequestStatus.WITHDRAWN }
      });
    }

    return updated;
  });

  for (const contactRequest of affectedContactRequests) {
    await createNotification({
      userId: contactRequest.requesterId,
      type: 'ORGAN_PLEDGE_CONTACT_CLOSED',
      title: 'Organ Pledge Contact Closed',
      body: 'The donor changed consent and closed active organ contact requests.',
      entityType: 'DonorContactRequest',
      entityId: contactRequest.id
    });
  }

  await logAudit({
    actorId: donorId,
    action: existing ? 'ORGAN_PLEDGE_UPDATED' : 'ORGAN_PLEDGE_CREATED',
    resourceType: 'OrganPledge',
    resourceId: pledge.id,
    ipAddress: req.ip
  });

  res.json({ pledge });
}

export async function searchDonors(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const bloodGroup = req.query.bloodGroup as BloodGroup | undefined;
  const city = typeof req.query.city === 'string' ? req.query.city : undefined;
  const lat = req.query.latitude ? Number(req.query.latitude) : null;
  const lon = req.query.longitude ? Number(req.query.longitude) : null;
  const allDonors = req.query.all === 'true';

  if (actor.role === UserRole.CARETAKER) {
    const links = await prisma.caretakerPatientRelationship.findMany({
      where: {
        caretakerId: actor.id,
        status: RelationshipStatus.ACTIVE,
        permissions: { assistDonorRequests: true }
      },
      select: { patientId: true }
    });
    if (links.length === 0) {
      throw new AppError('Donor assistance permission is required for your linked patient', 403);
    }
  }

  if (allDonors && !bloodGroup) {
    const profiles = await prisma.donorProfile.findMany({
      where: {
        ...(req.query.includeUnavailable !== 'true' ? { isAvailable: true } : {}),
        ...(city ? { location: { city: { contains: city, mode: 'insensitive' } } } : {}),
        user: { isActive: true }
      },
      include: {
        location: { select: { city: true, state: true } }
      },
      orderBy: [{ isAvailable: 'desc' }, { updatedAt: 'desc' }]
    });

    res.json({
      donors: profiles.map((donor, idx) => ({
        displayLabel: `Registered Donor #${idx + 1}`,
        bloodGroup: donor.bloodGroup,
        donationType: donor.donationType,
        isAvailable: donor.isAvailable,
        organPreferences: donor.consentOrganVisibility ? donor.organPreferences : [],
        city: donor.location?.city ?? null,
        state: donor.location?.state ?? null,
        distanceKm: null,
        contactPreview:
          donor.preferredContact === ContactMethod.IN_APP
            ? 'In-app messaging (consent-protected)'
            : donor.allowPhoneSharing
              ? 'Phone sharing enabled upon request acceptance'
              : 'In-app consent required'
      }))
    });
    return;
  }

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
    donors: donors.map((donor, idx) => ({
      displayLabel: `Compatible Donor #${idx + 1}`,
      bloodGroup: donor.bloodGroup,
      donationType: donor.donationType,
      isAvailable: donor.isAvailable,
      city: donor.city,
      state: donor.state,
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
  const demoAccess =
    actor.role === UserRole.DOCTOR ? await assertVerifiedDoctor(actor.id) : false;

  const categoryFilter =
    typeof req.query.category === 'string' && req.query.category.trim()
      ? req.query.category.trim()
      : undefined;
  const cityFilter =
    typeof req.query.city === 'string' && req.query.city.trim()
      ? req.query.city.trim().toLowerCase()
      : undefined;
  const contactOnly = req.query.contactOnly === 'true';

  const pledges = await prisma.organPledge.findMany({
    where: {
      status: OrganPledgeStatus.ACTIVE,
      consentVisibility: true,
      categories: { isEmpty: false },
      ...(contactOnly ? { consentContact: true } : {}),
      donor: {
        isActive: true,
        donorProfile: { isAvailable: true }
      }
    },
    select: {
      donorId: true,
      categories: true,
      consentContact: true,
      preferredContact: true,
      allowPhoneSharing: true,
      updatedAt: true,
      donor: {
        select: {
          donorProfile: {
            select: {
              bloodGroup: true,
              medicalEligibilityNote: true,
              location: { select: { city: true, state: true } }
            }
          }
        }
      }
    }
  });

  const filteredPledges = pledges.filter((pledge) => {
    if (categoryFilter && !organPreferencesMatchCategory(pledge.categories, categoryFilter)) {
      return false;
    }
    if (cityFilter) {
      const pCity = pledge.donor.donorProfile?.location?.city?.toLowerCase() ?? '';
      if (!pCity.includes(cityFilter)) return false;
    }
    return true;
  });

  if (actor.role === UserRole.PATIENT) {
    const counts = filteredPledges.flatMap((pledge) => pledge.categories).reduce<Record<string, number>>(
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
    pledges: filteredPledges.map((pledge, index) => ({
      donorRef: pledge.donorId,
      displayLabel: `Consenting donor ${index + 1}`,
      bloodGroup: pledge.donor.donorProfile?.bloodGroup,
      categories: pledge.categories,
      city: pledge.donor.donorProfile?.location?.city ?? null,
      state: pledge.donor.donorProfile?.location?.state ?? null,
      contactAllowed: pledge.consentContact,
      preferredContact: pledge.consentContact ? pledge.preferredContact : null,
      phoneMayBeShared:
        pledge.consentContact &&
        pledge.preferredContact === ContactMethod.PHONE &&
        pledge.allowPhoneSharing,
      updatedAt: pledge.updatedAt
    })),
    notice: demoAccess
      ? 'DEMO ACCESS: This doctor account is not officially verified. Pledge categories are not medical eligibility or compatibility determinations.'
      : 'Pledge categories are not medical eligibility or compatibility determinations.',
    demoAccess
  });
}

export async function createOrganContactRequest(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const { donorId, reason } = req.body as { donorId: string; reason: string };
  const demoAccess = await assertVerifiedDoctor(actor.id);
  const donor = await prisma.organPledge.findFirst({
    where: {
      donorId,
      status: OrganPledgeStatus.ACTIVE,
      consentVisibility: true,
      consentContact: true,
      categories: { isEmpty: false },
      donor: { isActive: true, donorProfile: { isAvailable: true } }
    },
    select: { donorId: true }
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
  res.status(201).json({ request: requestRecord, demoAccess });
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
    if (patientId) {
      const relationship = await prisma.patientDoctorRelationship.findUnique({
        where: { patientId_doctorId: { patientId, doctorId: actor.id } },
        select: { status: true }
      });
      if (relationship?.status !== RelationshipStatus.ACTIVE) {
        throw new AppError('An active patient relationship is required for this request', 403);
      }
    }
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
        organPreferences: { isEmpty: false },
        user: { isActive: true }
      },
      select: { userId: true, organPreferences: true }
    });
    const filtered = body.requestedDonationCategory
      ? organProfiles.filter((p) =>
          organPreferencesMatchCategory(p.organPreferences, body.requestedDonationCategory)
        )
      : organProfiles;
    matchedDonors = filtered.map((profile) => ({ donorId: profile.userId }));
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

  await notifyDonorRequestParties(
    createdRequest.id,
    actor.id,
    {
      type: 'DONOR_REQUEST_CREATED',
      title: `Donor Request Created (${bgLabel})`,
      body: `A ${body.urgency.toLowerCase()} request at ${body.hospitalName} notified ${matchedDonors.length} compatible donor(s).`
    }
  );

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
    const linkedPatients = await prisma.patientDoctorRelationship.findMany({
      where: { doctorId: actor.id, status: RelationshipStatus.ACTIVE },
      select: { patientId: true }
    });
    where = {
      OR: [
        { doctorId: actor.id },
        { createdById: actor.id },
        ...(linkedPatients.length > 0
          ? [{ patientId: { in: linkedPatients.map((relationship) => relationship.patientId) } }]
          : [])
      ]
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
    where = { patientId: { in: allowedPatientIds } };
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
    select: { id: true, hospitalName: true, status: true }
  });
  if (!request) {
    throw new AppError('Donor request not found', 404);
  }
  const invitedResponse = await prisma.donorResponse.findUnique({
    where: { requestId_donorId: { requestId, donorId } },
    select: { status: true }
  });
  if (!invitedResponse) {
    throw new AppError('You are not an invited donor for this request', 403);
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

  await notifyDonorRequestParties(
    requestId,
    donorId,
    {
      type: 'DONOR_RESPONSE_RECEIVED',
      title: `Donor Responded (${status})`,
      body: `A matched donor responded "${status}" to the request at ${request.hospitalName}.`
    },
    true
  );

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

  await notifyDonorRequestParties(
    requestId,
    donorId,
    {
      type: 'DONOR_RESPONSE_WITHDRAWN',
      title: 'Donor Response Withdrawn',
      body: `A donor withdrew their response for the request at ${request.hospitalName}.`
    },
    true
  );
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

  const isCreator = actor.role !== UserRole.CARETAKER && existing.createdById === actor.id;
  const isAssignedDoctor = actor.role === UserRole.DOCTOR && existing.doctorId === actor.id;
  const isPatient = actor.role === UserRole.PATIENT && existing.patientId === actor.id;
  const isLinkedDoctor =
    actor.role === UserRole.DOCTOR &&
    existing.patientId !== null &&
    (await isActiveDoctorForPatient(actor.id, existing.patientId));
  const isAuthorisedCaretaker =
    actor.role === UserRole.CARETAKER && existing.patientId !== null;
  if (actor.role === UserRole.CARETAKER && existing.patientId) {
    await assertCaretakerPermission(actor.id, existing.patientId, 'assistDonorRequests');
  }
  if (!isCreator && !isAssignedDoctor && !isLinkedDoctor && !isPatient && !isAuthorisedCaretaker) {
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
        status: {
          in: [
            DonorResponseStatus.NOTIFIED,
            DonorResponseStatus.LATER,
            DonorResponseStatus.ACCEPTED,
            DonorResponseStatus.CONTACTED
          ]
        }
      },
      data: { status: DonorResponseStatus.WITHDRAWN, consentToShareContact: false }
    });
    return request;
  });

  await notifyDonorRequestParties(
    requestId,
    actor.id,
    {
      type: 'DONOR_REQUEST_CANCELLED',
      title: 'Donor Request Cancelled',
      body: `The donor request at ${existing.hospitalName} was cancelled.`
    },
    true
  );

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

  const isCreator = actor.role !== UserRole.CARETAKER && existing.createdById === actor.id;
  const isAssignedDoctor = actor.role === UserRole.DOCTOR && existing.doctorId === actor.id;
  const isPatient = actor.role === UserRole.PATIENT && existing.patientId === actor.id;
  const isLinkedDoctor =
    actor.role === UserRole.DOCTOR &&
    existing.patientId !== null &&
    (await isActiveDoctorForPatient(actor.id, existing.patientId));
  const isAuthorisedCaretaker =
    actor.role === UserRole.CARETAKER && existing.patientId !== null;
  if (actor.role === UserRole.CARETAKER && existing.patientId) {
    await assertCaretakerPermission(actor.id, existing.patientId, 'assistDonorRequests');
  }
  if (!isCreator && !isAssignedDoctor && !isLinkedDoctor && !isPatient && !isAuthorisedCaretaker) {
    throw new AppError('Not authorised to update this donor request', 403);
  }

  const allowedNextStatuses: DonorRequestStatus[] = [
    DonorRequestStatus.CONTACTED,
    DonorRequestStatus.FULFILLED,
    DonorRequestStatus.CANCELLED
  ];
  if (!allowedNextStatuses.includes(status)) {
    throw new AppError('Unsupported donor request status transition', 400);
  }
  const activeStatuses: DonorRequestStatus[] = [
    DonorRequestStatus.PENDING,
    DonorRequestStatus.NOTIFYING,
    DonorRequestStatus.RESPONDED,
    DonorRequestStatus.ACCEPTED,
    DonorRequestStatus.CONTACTED
  ];
  if (!activeStatuses.includes(existing.status)) {
    throw new AppError('This donor request is already finalised', 400);
  }

  if (status === DonorRequestStatus.CONTACTED || status === DonorRequestStatus.FULFILLED) {
    if (!donorId) {
      throw new AppError('A responding donor must be selected for this status change', 400);
    }
    const response = await prisma.donorResponse.findUnique({
      where: { requestId_donorId: { requestId, donorId } },
      select: { status: true }
    });
    const acceptedStatuses: DonorResponseStatus[] = [
      DonorResponseStatus.ACCEPTED,
      DonorResponseStatus.CONTACTED
    ];
    if (!response || !acceptedStatuses.includes(response.status)) {
      throw new AppError('Only a donor who accepted this request can be contacted or fulfilled', 409);
    }
    if (status === DonorRequestStatus.CONTACTED && existing.status !== DonorRequestStatus.ACCEPTED) {
      throw new AppError('Only accepted donor requests can be marked contacted', 409);
    }
    if (
      status === DonorRequestStatus.FULFILLED &&
      unitsDonated !== undefined &&
      unitsDonated > existing.unitsNeeded
    ) {
      throw new AppError('Donated units cannot exceed the number of requested units', 400);
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (status === DonorRequestStatus.CANCELLED) {
      await tx.donorResponse.updateMany({
        where: {
          requestId,
          status: {
            in: [
              DonorResponseStatus.NOTIFIED,
              DonorResponseStatus.LATER,
              DonorResponseStatus.ACCEPTED,
              DonorResponseStatus.CONTACTED
            ]
          }
        },
        data: { status: DonorResponseStatus.WITHDRAWN, consentToShareContact: false }
      });
    }
    const allowedCurrentStatuses =
      status === DonorRequestStatus.CONTACTED
        ? [DonorRequestStatus.ACCEPTED]
        : status === DonorRequestStatus.FULFILLED
          ? [DonorRequestStatus.ACCEPTED, DonorRequestStatus.CONTACTED]
          : activeStatuses;
    const claimedRequest = await tx.donorRequest.updateMany({
      data: { status },
      where: { id: requestId, status: { in: allowedCurrentStatuses } }
    });
    if (claimedRequest.count === 0) {
      throw new AppError('This donor request has already changed status', 409);
    }
    const reqUpdated = await tx.donorRequest.findUniqueOrThrow({ where: { id: requestId } });

    if (status === DonorRequestStatus.CONTACTED && donorId) {
      const updatedResponse = await tx.donorResponse.updateMany({
        where: { requestId, donorId, status: DonorResponseStatus.ACCEPTED },
        data: { status: DonorResponseStatus.CONTACTED }
      });
      if (updatedResponse.count === 0) {
        throw new AppError('The donor response is no longer available', 409);
      }
    }

    if (status === DonorRequestStatus.FULFILLED && donorId) {
      const updatedResponse = await tx.donorResponse.updateMany({
        where: {
          requestId,
          donorId,
          status: { in: [DonorResponseStatus.ACCEPTED, DonorResponseStatus.CONTACTED] }
        },
        data: { status: DonorResponseStatus.COMPLETED }
      });
      if (updatedResponse.count === 0) {
        throw new AppError('The donor response is no longer available', 409);
      }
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

  await notifyDonorRequestParties(
    requestId,
    actor.id,
    {
      type: `DONOR_REQUEST_${status}`,
      title: `Donor Request ${status.toLowerCase()}`,
      body: `The donor request at ${existing.hospitalName} is now ${status.toLowerCase()}.`
    },
    true
  );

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

export async function deleteDonationHistoryEntry(req: Request, res: Response): Promise<void> {
  const donorId = req.user!.id;
  const entryId = String(req.params.id);

  const entry = await prisma.donationHistory.findUnique({ where: { id: entryId } });
  if (!entry || entry.donorId !== donorId) {
    throw new AppError('Donation history record not found', 404);
  }
  if (entry.requestId || entry.verifiedByDoctorId) {
    throw new AppError('Clinically verified or request-linked donation records cannot be deleted', 400);
  }

  await prisma.donationHistory.delete({ where: { id: entryId } });
  await logAudit({
    actorId: donorId,
    action: 'DONATION_HISTORY_DELETED',
    resourceType: 'DonationHistory',
    resourceId: entryId,
    ipAddress: req.ip
  });
  res.json({ message: 'Donation history entry deleted' });
}

export async function withdrawOrganPledge(req: Request, res: Response): Promise<void> {
  const donorId = req.user!.id;
  const profile = await prisma.donorProfile.findUnique({ where: { userId: donorId } });
  if (!profile) {
    throw new AppError('Donor profile not found', 404);
  }

  const pendingContactRequests = await prisma.donorContactRequest.findMany({
    where: {
      donorId,
      status: { in: [DonorContactRequestStatus.PENDING, DonorContactRequestStatus.ACCEPTED] }
    },
    select: { id: true, requesterId: true }
  });

  await prisma.$transaction(async (tx) => {
    await tx.donorProfile.update({
      where: { userId: donorId },
      data: {
        consentOrganInterest: false,
        consentOrganVisibility: false,
        consentOrganContact: false,
        organPreferences: [],
        donationType:
          profile.donationType === DonationType.ORGAN ? DonationType.BLOOD : profile.donationType
      }
    });

    const pledge = await tx.organPledge.findUnique({ where: { donorId } });
    if (pledge && pledge.status === OrganPledgeStatus.ACTIVE) {
      await tx.organPledge.update({
        where: { id: pledge.id },
        data: {
          status: OrganPledgeStatus.WITHDRAWN,
          consentVisibility: false,
          consentContact: false,
          withdrawnAt: new Date()
        }
      });
      await tx.organPledgeEvent.create({
        data: {
          pledgeId: pledge.id,
          actorId: donorId,
          action: 'WITHDRAWN',
          details: { reason: 'Donor withdrew pledge' }
        }
      });
    }

    if (pendingContactRequests.length > 0) {
      await tx.donorContactRequest.updateMany({
        where: {
          donorId,
          status: { in: [DonorContactRequestStatus.PENDING, DonorContactRequestStatus.ACCEPTED] }
        },
        data: { status: DonorContactRequestStatus.WITHDRAWN }
      });
    }
  });

  for (const contactReq of pendingContactRequests) {
    await createNotification({
      userId: contactReq.requesterId,
      type: 'ORGAN_PLEDGE_WITHDRAWN',
      title: 'Donor Withdrew Organ Pledge',
      body: 'A donor withdrew their organ pledge and closed active contact requests.',
      entityType: 'DonorContactRequest',
      entityId: contactReq.id
    });
  }

  await logAudit({
    actorId: donorId,
    action: 'ORGAN_PLEDGE_WITHDRAWN',
    resourceType: 'DonorProfile',
    resourceId: profile.id,
    ipAddress: req.ip
  });

  res.json({ message: 'Organ pledge withdrawn and contact requests closed' });
}
