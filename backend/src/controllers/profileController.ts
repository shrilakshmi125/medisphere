import { Request, Response } from 'express';
import {
  ContactMethod,
  DonorContactRequestStatus,
  OrganPledgeStatus,
  UserRole
} from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { logAudit } from '../utils/audit.js';
import { verifyPassword, hashPassword } from '../utils/crypto.js';

export async function updateProfile(req: Request, res: Response): Promise<void> {
  const userId = req.user!.id;
  const role = req.user!.role;
  const { fullName, phone, profileImageUrl, location, profileData } = req.body;

  // Never allow client to escalate role or doctor verification via profile update
  if ('role' in req.body || (profileData && 'isVerified' in profileData)) {
    throw new AppError('Role and verification status cannot be modified directly', 403);
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: {
        ...(fullName ? { fullName } : {}),
        ...(phone ? { phone } : {}),
        ...(profileImageUrl !== undefined ? { profileImageUrl } : {})
      }
    });

    let locationId: string | undefined;
    if (location && location.address) {
      const createdLoc = await tx.location.create({
        data: {
          address: location.address,
          city: location.city ?? null,
          state: location.state ?? null,
          country: location.country ?? null,
          postalCode: location.postalCode ?? null,
          latitude: location.latitude ?? null,
          longitude: location.longitude ?? null,
          source: location.source ?? 'MANUAL'
        }
      });
      locationId = createdLoc.id;
    }

    if (role === UserRole.PATIENT) {
      await tx.patientProfile.update({
        where: { userId },
        data: {
          ...(profileData?.bloodGroup !== undefined ? { bloodGroup: profileData.bloodGroup } : {}),
          ...(profileData?.age !== undefined ? { age: Number(profileData.age) } : {}),
          ...(profileData?.gender !== undefined ? { gender: profileData.gender } : {}),
          ...(profileData?.allergies !== undefined ? { allergies: profileData.allergies } : {}),
          ...(profileData?.medicalNotes !== undefined
            ? { medicalNotes: profileData.medicalNotes }
            : {}),
          ...(locationId ? { locationId } : {})
        }
      });
    } else if (role === UserRole.DOCTOR) {
      await tx.doctorProfile.update({
        where: { userId },
        data: {
          ...(profileData?.specialization ? { specialization: profileData.specialization } : {}),
          ...(profileData?.qualifications ? { qualifications: profileData.qualifications } : {}),
          ...(profileData?.experienceYears !== undefined
            ? { experienceYears: Number(profileData.experienceYears) }
            : {}),
          ...(profileData?.hospitalName ? { hospitalName: profileData.hospitalName } : {}),
          ...(profileData?.clinicAddress !== undefined
            ? { clinicAddress: profileData.clinicAddress }
            : {}),
          ...(profileData?.consultationFee !== undefined
            ? { consultationFee: Number(profileData.consultationFee) }
            : {}),
          ...(profileData?.bio !== undefined ? { bio: profileData.bio } : {}),
          ...(locationId ? { locationId } : {})
        }
      });
    } else if (role === UserRole.DONOR) {
      const donorProfile = await tx.donorProfile.update({
        where: { userId },
        data: {
          ...(profileData?.bloodGroup ? { bloodGroup: profileData.bloodGroup } : {}),
          ...(profileData?.donationType ? { donationType: profileData.donationType } : {}),
          ...(profileData?.isAvailable !== undefined
            ? { isAvailable: Boolean(profileData.isAvailable) }
            : {}),
          ...(profileData?.availabilityNote !== undefined
            ? { availabilityNote: profileData.availabilityNote }
            : {}),
          ...(profileData?.preferredContact
            ? { preferredContact: profileData.preferredContact }
            : {}),
          ...(profileData?.allowPhoneSharing !== undefined
            ? { allowPhoneSharing: Boolean(profileData.allowPhoneSharing) }
            : {}),
          ...(profileData?.consentBloodDonation !== undefined
            ? { consentBloodDonation: Boolean(profileData.consentBloodDonation) }
            : {}),
          ...(profileData?.consentOrganInterest !== undefined
            ? { consentOrganInterest: Boolean(profileData.consentOrganInterest) }
            : {}),
          ...(profileData?.consentOrganInterest === false
            ? { consentOrganVisibility: false, consentOrganContact: false }
            : profileData?.consentOrganVisibility !== undefined
              ? {
                  consentOrganVisibility: Boolean(profileData.consentOrganVisibility),
                  ...(profileData.consentOrganVisibility === false ? { consentOrganContact: false } : {})
                }
              : {}),
          ...(profileData?.consentOrganInterest !== false &&
          profileData?.consentOrganVisibility !== false &&
          profileData?.consentOrganContact !== undefined
            ? { consentOrganContact: Boolean(profileData.consentOrganContact) }
            : {}),
          ...(Array.isArray(profileData?.organPreferences)
            ? { organPreferences: profileData.organPreferences }
            : {}),
          ...(profileData?.medicalEligibilityNote !== undefined
            ? { medicalEligibilityNote: profileData.medicalEligibilityNote }
            : {}),
          ...(locationId ? { locationId } : {})
        }
      });

      const pledgeFieldsChanged =
        profileData?.consentOrganInterest !== undefined ||
        profileData?.consentOrganVisibility !== undefined ||
        profileData?.consentOrganContact !== undefined ||
        profileData?.organPreferences !== undefined ||
        profileData?.preferredContact !== undefined ||
        profileData?.allowPhoneSharing !== undefined;

      if (pledgeFieldsChanged) {
        const existingPledge = await tx.organPledge.findUnique({ where: { donorId: userId } });
        const shouldWithdraw =
          !donorProfile.consentOrganInterest ||
          donorProfile.organPreferences.length === 0;

        if (shouldWithdraw) {
          await tx.donorProfile.update({
            where: { userId },
            data: {
              consentOrganInterest: false,
              consentOrganVisibility: false,
              consentOrganContact: false
            }
          });
          if (existingPledge && existingPledge.status === OrganPledgeStatus.ACTIVE) {
            await tx.organPledge.update({
              where: { id: existingPledge.id },
              data: {
                status: OrganPledgeStatus.WITHDRAWN,
                consentVisibility: false,
                consentContact: false,
                withdrawnAt: new Date()
              }
            });
            await tx.organPledgeEvent.create({
              data: {
                pledgeId: existingPledge.id,
                actorId: userId,
                action: 'WITHDRAWN',
                details: { reason: 'Profile consent or categories changed' }
              }
            });
          }
        } else {
          const pledge = await tx.organPledge.upsert({
            where: { donorId: userId },
            create: {
              donorId: userId,
              status: OrganPledgeStatus.ACTIVE,
              categories: donorProfile.organPreferences,
              consentVisibility: donorProfile.consentOrganVisibility,
              consentContact: donorProfile.consentOrganContact,
              preferredContact: donorProfile.preferredContact,
              allowPhoneSharing:
                donorProfile.preferredContact === ContactMethod.PHONE &&
                donorProfile.allowPhoneSharing
            },
            update: {
              status: OrganPledgeStatus.ACTIVE,
              categories: donorProfile.organPreferences,
              consentVisibility: donorProfile.consentOrganVisibility,
              consentContact: donorProfile.consentOrganContact,
              preferredContact: donorProfile.preferredContact,
              allowPhoneSharing:
                donorProfile.preferredContact === ContactMethod.PHONE &&
                donorProfile.allowPhoneSharing,
              withdrawnAt: null
            }
          });
          await tx.organPledgeEvent.create({
            data: {
              pledgeId: pledge.id,
              actorId: userId,
              action: existingPledge ? 'UPDATED' : 'CREATED',
              details: {
                categories: donorProfile.organPreferences,
                consentVisibility: donorProfile.consentOrganVisibility,
                consentContact: donorProfile.consentOrganContact
              }
            }
          });
        }
      }

      if (
        profileData?.consentOrganInterest === false ||
        profileData?.consentOrganVisibility === false ||
        profileData?.consentOrganContact === false
      ) {
        await tx.donorContactRequest.updateMany({
          where: {
            donorId: userId,
            status: {
              in: [DonorContactRequestStatus.PENDING, DonorContactRequestStatus.ACCEPTED]
            }
          },
          data: { status: DonorContactRequestStatus.WITHDRAWN }
        });
      }
    } else if (role === UserRole.CARETAKER) {
      await tx.caretakerProfile.update({
        where: { userId },
        data: {
          ...(profileData?.defaultRelationship
            ? { defaultRelationship: profileData.defaultRelationship }
            : {}),
          ...(profileData?.bio !== undefined ? { bio: profileData.bio } : {}),
          ...(locationId ? { locationId } : {})
        }
      });
    }
  });

  await logAudit({
    actorId: userId,
    action: 'PROFILE_UPDATED',
    resourceType: 'User',
    resourceId: userId,
    ipAddress: req.ip
  });

  const updated = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      phone: true,
      fullName: true,
      role: true,
      profileImageUrl: true,
      emailVerified: true,
      patientProfile: { include: { location: true } },
      doctorProfile: { include: { location: true, verification: true } },
      donorProfile: { include: { location: true } },
      caretakerProfile: { include: { location: true } }
    }
  });

  res.json({ user: updated });
}

export async function changePassword(req: Request, res: Response): Promise<void> {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword || String(newPassword).length < 8) {
    throw new AppError('Current password and new password (min 8 chars) are required', 400);
  }

  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user) throw new AppError('User not found', 404);

  const valid = await verifyPassword(currentPassword, user.passwordHash);
  if (!valid) throw new AppError('Current password is incorrect', 400);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(newPassword) }
    }),
    prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() }
    })
  ]);

  res.json({ message: 'Password updated successfully' });
}

export async function getSessions(req: Request, res: Response): Promise<void> {
  const sessions = await prisma.refreshToken.findMany({
    where: { userId: req.user!.id, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, userAgent: true, ipAddress: true, createdAt: true, expiresAt: true },
    orderBy: { createdAt: 'desc' }
  });
  res.json({ sessions });
}

export async function revokeSession(req: Request, res: Response): Promise<void> {
  const sessionId = String(req.params.id);
  await prisma.refreshToken.updateMany({
    where: { id: sessionId, userId: req.user!.id },
    data: { revokedAt: new Date() }
  });
  res.json({ message: 'Session revoked' });
}
