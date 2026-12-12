import { Request, Response } from 'express';
import { OrganPledgeStatus, RelationshipStatus, UserRole } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  generateSecureToken,
  hashPassword,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyPassword,
  verifyRefreshToken
} from '../utils/crypto.js';
import { logAudit } from '../utils/audit.js';
import { sendPasswordResetEmail, sendVerificationEmail } from '../services/emailService.js';
import { createNotification } from '../services/notificationService.js';

async function issueSessionTokens(user: { id: string; role: UserRole; email: string }, req: Request) {
  const tokenId = generateSecureToken(16);
  const accessToken = signAccessToken({ sub: user.id, role: user.role, email: user.email });
  const refreshToken = signRefreshToken({ sub: user.id, tokenId });
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      userAgent: req.headers['user-agent']?.slice(0, 250) ?? null,
      ipAddress: req.ip ?? null,
      expiresAt
    }
  });

  return { accessToken, refreshToken };
}

export async function register(req: Request, res: Response): Promise<void> {
  const data = req.body;

  const existing = await prisma.user.findUnique({
    where: { email: data.email }
  });
  if (existing) {
    throw new AppError('An account with this email already exists', 409);
  }

  const passwordHash = await hashPassword(data.password);
  const emailVerifyToken = generateSecureToken(24);
  const emailVerifyExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

  const createdUser = await prisma.$transaction(async (tx) => {
    let locationId: string | null = null;
    if (data.location) {
      const loc = await tx.location.create({
        data: {
          address: data.location.address,
          city: data.location.city ?? null,
          state: data.location.state ?? null,
          country: data.location.country ?? null,
          postalCode: data.location.postalCode ?? null,
          latitude: data.location.latitude ?? null,
          longitude: data.location.longitude ?? null,
          source: data.location.source ?? 'MANUAL'
        }
      });
      locationId = loc.id;
    }

    const user = await tx.user.create({
      data: {
        email: data.email,
        phone: data.phone,
        passwordHash,
        fullName: data.fullName,
        role: data.role,
        profileImageUrl: data.profileImageUrl ?? null,
        emailVerified: env.email.provider === 'disabled',
        emailVerifyToken: env.email.provider === 'smtp' ? hashToken(emailVerifyToken) : null,
        emailVerifyExpires: env.email.provider === 'smtp' ? emailVerifyExpires : null,
        lastLoginAt: new Date()
      }
    });

    if (data.role === UserRole.PATIENT) {
      await tx.patientProfile.create({
        data: {
          userId: user.id,
          dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null,
          age: data.age ?? null,
          bloodGroup: data.bloodGroup ?? null,
          gender: data.gender ?? null,
          allergies: data.allergies ?? null,
          locationId
        }
      });

      if (data.emergencyContact) {
        await tx.emergencyContact.create({
          data: {
            patientId: user.id,
            name: data.emergencyContact.name,
            relationship: data.emergencyContact.relationship,
            phone: data.emergencyContact.phone,
            email: data.emergencyContact.email ?? null,
            emergencyServiceNumber:
              data.emergencyContact.emergencyServiceNumber ?? env.defaultEmergencyNumber,
            isPrimary: true
          }
        });
      }
    } else if (data.role === UserRole.DOCTOR) {
      const doctorProfile = await tx.doctorProfile.create({
        data: {
          userId: user.id,
          specialization: data.specialization,
          qualifications: data.qualifications,
          experienceYears: data.experienceYears,
          registrationNumber: data.registrationNumber,
          registrationCouncil: data.registrationCouncil ?? null,
          hospitalName: data.hospitalName,
          clinicAddress: data.clinicAddress ?? null,
          consultationFee: data.consultationFee,
          bio: data.bio ?? null,
          isVerified: false, // Never represent unverified doctors as verified on signup
          locationId
        }
      });

      await tx.doctorVerification.create({
        data: {
          doctorProfileId: doctorProfile.id,
          registrationNumber: data.registrationNumber,
          issuingAuthority: data.registrationCouncil ?? null,
          status: 'PENDING'
        }
      });
    } else if (data.role === UserRole.DONOR) {
      const organVisibility = Boolean(data.consentOrganVisibility);
      const organContact = organVisibility && Boolean(data.consentOrganContact);
      const allowPhoneSharing =
        data.preferredContact === 'PHONE' && Boolean(data.allowPhoneSharing);
      await tx.donorProfile.create({
        data: {
          userId: user.id,
          bloodGroup: data.bloodGroup,
          donationType: data.donationType,
          isAvailable: data.isAvailable,
          preferredContact: data.preferredContact,
          allowPhoneSharing,
          consentBloodDonation: data.consentBloodDonation,
          consentOrganInterest: data.consentOrganInterest,
          consentOrganVisibility: organVisibility,
          consentOrganContact: organContact,
          organPreferences: data.organPreferences ?? [],
          lastDonationDate: data.lastDonationDate ? new Date(data.lastDonationDate) : null,
          medicalEligibilityNote: data.medicalEligibilityNote ?? null,
          locationId
        }
      });
      if (data.consentOrganInterest && data.organPreferences.length > 0) {
        const pledge = await tx.organPledge.create({
          data: {
            donorId: user.id,
            status: OrganPledgeStatus.ACTIVE,
            categories: data.organPreferences,
            consentVisibility: organVisibility,
            consentContact: organContact,
            preferredContact: data.preferredContact,
            allowPhoneSharing:
              allowPhoneSharing
          }
        });
        await tx.organPledgeEvent.create({
          data: {
            pledgeId: pledge.id,
            actorId: user.id,
            action: 'CREATED',
            details: {
              source: 'REGISTRATION',
              categories: data.organPreferences,
              consentVisibility: organVisibility,
              consentContact: organContact
            }
          }
        });
      }
    } else if (data.role === UserRole.CARETAKER) {
      await tx.caretakerProfile.create({
        data: {
          userId: user.id,
          defaultRelationship: data.defaultRelationship,
          bio: data.bio ?? null,
          locationId
        }
      });

      if (data.patientEmail || data.inviteCode) {
        if (data.inviteCode) {
          const invite = await tx.caretakerPatientRelationship.findUnique({
            where: { inviteCode: data.inviteCode }
          });
          if (invite && invite.status === RelationshipStatus.PENDING) {
            await tx.caretakerPatientRelationship.update({
              where: { id: invite.id },
              data: {
                caretakerId: user.id,
                status: RelationshipStatus.ACTIVE,
                inviteCode: null
              }
            });
          }
        } else if (data.patientEmail) {
          const patient = await tx.user.findUnique({
            where: { email: data.patientEmail }
          });
          if (patient && patient.role === UserRole.PATIENT) {
            const rel = await tx.caretakerPatientRelationship.create({
              data: {
                patientId: patient.id,
                caretakerId: user.id,
                relationship: data.defaultRelationship,
                status: RelationshipStatus.PENDING,
                invitedBy: UserRole.CARETAKER
              }
            });
            await tx.caretakerPermission.create({
              data: { relationshipId: rel.id }
            });
          }
        }
      }
    }

    return user;
  });

  if (data.role === UserRole.CARETAKER && data.patientEmail) {
    const patient = await prisma.user.findUnique({ where: { email: data.patientEmail } });
    if (patient && patient.role === UserRole.PATIENT) {
      await createNotification({
        userId: patient.id,
        type: 'CARETAKER_REQUEST',
        title: 'Caretaker Link Request',
        body: `${createdUser.fullName} requested to link as your caretaker (${data.defaultRelationship}). Review and set permissions in your Caretakers tab.`,
        entityType: 'CaretakerPatientRelationship',
        entityId: createdUser.id
      });
    }
  }

  let emailStatus: { configured: boolean; sent: boolean; reason?: string } = {
    configured: env.email.provider === 'smtp',
    sent: false
  };
  if (env.email.provider === 'smtp') {
    emailStatus = await sendVerificationEmail(createdUser.email, createdUser.fullName, emailVerifyToken);
  }

  const tokens = await issueSessionTokens(createdUser, req);
  await logAudit({
    actorId: createdUser.id,
    action: 'USER_REGISTERED',
    resourceType: 'User',
    resourceId: createdUser.id,
    metadata: { role: createdUser.role },
    ipAddress: req.ip
  });

  res.status(201).json({
    user: {
      id: createdUser.id,
      email: createdUser.email,
      phone: createdUser.phone,
      fullName: createdUser.fullName,
      role: createdUser.role,
      emailVerified: createdUser.emailVerified
    },
    ...tokens,
    emailVerification: emailStatus
  });
}

export async function login(req: Request, res: Response): Promise<void> {
  const { email, password } = req.body;
  const user = await prisma.user.findUnique({
    where: { email },
    include: {
      patientProfile: { include: { location: true } },
      doctorProfile: { include: { location: true, verification: true } },
      donorProfile: { include: { location: true } },
      caretakerProfile: { include: { location: true } }
    }
  });

  if (!user || !user.isActive) {
    throw new AppError('Invalid email or password', 401);
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    throw new AppError('Invalid email or password', 401);
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() }
  });

  const tokens = await issueSessionTokens(user, req);
  await logAudit({
    actorId: user.id,
    action: 'USER_LOGIN',
    resourceType: 'User',
    resourceId: user.id,
    ipAddress: req.ip
  });

  res.json({
    user: {
      id: user.id,
      email: user.email,
      phone: user.phone,
      fullName: user.fullName,
      role: user.role,
      profileImageUrl: user.profileImageUrl,
      emailVerified: user.emailVerified,
      doctorVerified: user.doctorProfile?.isVerified ?? null,
      patientProfile: user.patientProfile,
      doctorProfile: user.doctorProfile,
      donorProfile: user.donorProfile,
      caretakerProfile: user.caretakerProfile
    },
    ...tokens
  });
}

export async function refresh(req: Request, res: Response): Promise<void> {
  const token = req.body?.refreshToken as string | undefined;
  if (!token) {
    throw new AppError('Refresh token is required', 400);
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(token);
  } catch {
    throw new AppError('Invalid or expired refresh token', 401);
  }

  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true }
  });

  if (!stored || stored.revokedAt || stored.expiresAt < new Date() || !stored.user.isActive) {
    throw new AppError('Refresh session is no longer valid', 401);
  }

  await prisma.refreshToken.update({
    where: { id: stored.id },
    data: { revokedAt: new Date() }
  });

  const tokens = await issueSessionTokens(stored.user, req);
  res.json(tokens);
}

export async function logout(req: Request, res: Response): Promise<void> {
  const refreshToken = req.body?.refreshToken as string | undefined;
  if (refreshToken) {
    await prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() }
    });
  } else if (req.user) {
    await prisma.refreshToken.updateMany({
      where: { userId: req.user.id, revokedAt: null },
      data: { revokedAt: new Date() }
    });
  }

  res.json({ message: 'Logged out successfully' });
}

export async function forgotPassword(req: Request, res: Response): Promise<void> {
  const email = String(req.body?.email ?? '')
    .trim()
    .toLowerCase();
  if (!email) {
    throw new AppError('Email is required', 400);
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    res.json({
      message: 'If an account matches that email and SMTP is configured, reset instructions have been sent.',
      emailDelivery: { configured: env.email.provider === 'smtp', sent: false }
    });
    return;
  }

  const rawToken = generateSecureToken(24);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      resetPasswordToken: hashToken(rawToken),
      resetPasswordExpires: new Date(Date.now() + 60 * 60 * 1000)
    }
  });

  const emailDelivery = await sendPasswordResetEmail(user.email, user.fullName, rawToken);
  res.json({
    message: emailDelivery.sent
      ? 'Password reset instructions sent to your email.'
      : 'Password reset token generated, but email delivery is not configured on this server.',
    emailDelivery
  });
}

export async function resetPassword(req: Request, res: Response): Promise<void> {
  const token = String(req.body?.token ?? '').trim();
  const newPassword = String(req.body?.password ?? '');
  if (!token || newPassword.length < 8) {
    throw new AppError('Valid reset token and password (min 8 chars) are required', 400);
  }

  const user = await prisma.user.findFirst({
    where: {
      resetPasswordToken: hashToken(token),
      resetPasswordExpires: { gt: new Date() }
    }
  });

  if (!user) {
    throw new AppError('Reset token is invalid or expired', 400);
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await hashPassword(newPassword),
        resetPasswordToken: null,
        resetPasswordExpires: null
      }
    }),
    prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() }
    })
  ]);

  res.json({ message: 'Password reset successfully. Please log in with your new password.' });
}

export async function verifyEmail(req: Request, res: Response): Promise<void> {
  const token = String(req.query?.token ?? req.body?.token ?? '').trim();
  if (!token) {
    throw new AppError('Verification token is required', 400);
  }

  const user = await prisma.user.findFirst({
    where: {
      emailVerifyToken: hashToken(token),
      emailVerifyExpires: { gt: new Date() }
    }
  });

  if (!user) {
    throw new AppError('Verification token is invalid or expired', 400);
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      emailVerified: true,
      emailVerifyToken: null,
      emailVerifyExpires: null
    }
  });

  res.json({ message: 'Email verified successfully' });
}

export async function getMe(req: Request, res: Response): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.id },
    select: {
      id: true,
      email: true,
      phone: true,
      fullName: true,
      role: true,
      profileImageUrl: true,
      emailVerified: true,
      createdAt: true,
      lastLoginAt: true,
      patientProfile: { include: { location: true } },
      doctorProfile: { include: { location: true, verification: true } },
      donorProfile: { include: { location: true } },
      caretakerProfile: { include: { location: true } }
    }
  });

  if (!user) {
    throw new AppError('User not found', 404);
  }

  res.json({ user });
}
