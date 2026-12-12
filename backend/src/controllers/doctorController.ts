import { Request, Response } from 'express';
import { SlotStatus, VerificationStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { logAudit } from '../utils/audit.js';
import { parseKolkataDateAndTime, parseKolkataDateStart } from '../utils/timezone.js';

export async function listDoctors(req: Request, res: Response): Promise<void> {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const specialization =
    typeof req.query.specialization === 'string' ? req.query.specialization.trim() : '';
  const location = typeof req.query.location === 'string' ? req.query.location.trim() : '';
  const verifiedOnly = req.query.verifiedOnly === 'true';

  const doctors = await prisma.doctorProfile.findMany({
    where: {
      user: { isActive: true },
      ...(verifiedOnly ? { isVerified: true } : {}),
      ...(specialization
        ? { specialization: { contains: specialization, mode: 'insensitive' } }
        : {}),
      ...(q
        ? {
            OR: [
              { user: { fullName: { contains: q, mode: 'insensitive' } } },
              { specialization: { contains: q, mode: 'insensitive' } },
              { hospitalName: { contains: q, mode: 'insensitive' } }
            ]
          }
        : {}),
      ...(location
        ? {
            OR: [
              { clinicAddress: { contains: location, mode: 'insensitive' } },
              { hospitalName: { contains: location, mode: 'insensitive' } },
              { location: { city: { contains: location, mode: 'insensitive' } } },
              { location: { address: { contains: location, mode: 'insensitive' } } }
            ]
          }
        : {})
    },
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
          profileImageUrl: true,
          doctorSlots: {
            where: {
              status: SlotStatus.AVAILABLE,
              startTime: { gte: new Date() }
            },
            orderBy: { startTime: 'asc' },
            take: 10
          }
        }
      },
      location: true,
      verification: {
        select: { status: true, verifiedAt: true }
      }
    },
    orderBy: [{ isVerified: 'desc' }, { experienceYears: 'desc' }]
  });

  res.json({
    doctors: doctors.map((d) => ({
      doctorId: d.userId,
      profileId: d.id,
      fullName: d.user.fullName,
      profileImageUrl: d.user.profileImageUrl,
      specialization: d.specialization,
      qualifications: d.qualifications,
      experienceYears: d.experienceYears,
      hospitalName: d.hospitalName,
      clinicAddress: d.clinicAddress,
      consultationFee: d.consultationFee,
      bio: d.bio,
      isVerified: d.isVerified,
      verificationStatus: d.verification?.status ?? 'PENDING',
      location: d.location,
      availableSlots: d.user.doctorSlots
    }))
  });
}

export async function getDoctorDetails(req: Request, res: Response): Promise<void> {
  const doctorId = String(req.params.doctorId);
  const doctor = await prisma.doctorProfile.findUnique({
    where: { userId: doctorId },
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
          profileImageUrl: true,
          doctorSlots: {
            where: {
              status: SlotStatus.AVAILABLE,
              startTime: { gte: new Date() }
            },
            orderBy: { startTime: 'asc' }
          }
        }
      },
      location: true,
      verification: { select: { status: true, registrationNumber: true, issuingAuthority: true } }
    }
  });

  if (!doctor) {
    throw new AppError('Doctor not found', 404);
  }

  res.json({
    doctor: {
      doctorId: doctor.userId,
      fullName: doctor.user.fullName,
      profileImageUrl: doctor.user.profileImageUrl,
      specialization: doctor.specialization,
      qualifications: doctor.qualifications,
      experienceYears: doctor.experienceYears,
      registrationNumber: doctor.registrationNumber,
      hospitalName: doctor.hospitalName,
      clinicAddress: doctor.clinicAddress,
      consultationFee: doctor.consultationFee,
      bio: doctor.bio,
      isVerified: doctor.isVerified,
      verificationStatus: doctor.verification?.status ?? 'PENDING',
      location: doctor.location,
      availableSlots: doctor.user.doctorSlots
    }
  });
}

export async function publishSlots(req: Request, res: Response): Promise<void> {
  const doctorId = req.user!.id;
  const { date, startTime, endTime, durationMins } = req.body;

  let dateBase: Date;
  let windowStart: Date;
  let windowEnd: Date;
  try {
    dateBase = parseKolkataDateStart(String(date));
    windowStart = parseKolkataDateAndTime(String(date), String(startTime));
    windowEnd = parseKolkataDateAndTime(String(date), String(endTime));
  } catch {
    throw new AppError('Invalid date or time format. Use YYYY-MM-DD and HH:MM', 400);
  }

  if (windowEnd <= windowStart) {
    throw new AppError('End time must be after start time', 400);
  }
  if (windowStart < new Date()) {
    throw new AppError('Cannot publish appointment slots in the past', 400);
  }

  const candidateSlots: Array<{ start: Date; end: Date }> = [];
  let cursor = new Date(windowStart);
  while (cursor.getTime() + durationMins * 60 * 1000 <= windowEnd.getTime()) {
    const slotEnd = new Date(cursor.getTime() + durationMins * 60 * 1000);
    candidateSlots.push({ start: new Date(cursor), end: slotEnd });
    cursor = slotEnd;
  }

  if (candidateSlots.length === 0) {
    throw new AppError('Time window is smaller than consultation duration', 400);
  }

  // Prevent overlapping slots for this doctor
  const existingOverlaps = await prisma.appointmentSlot.findMany({
    where: {
      doctorId,
      status: { not: SlotStatus.CANCELLED },
      startTime: { lt: windowEnd },
      endTime: { gt: windowStart }
    }
  });

  if (existingOverlaps.length > 0) {
    throw new AppError('One or more slots overlap with existing published slots', 409);
  }

  const created = await prisma.$transaction(
    candidateSlots.map((slot) =>
      prisma.appointmentSlot.create({
        data: {
          doctorId,
          date: dateBase,
          startTime: slot.start,
          endTime: slot.end,
          durationMins,
          status: SlotStatus.AVAILABLE
        }
      })
    )
  );

  await logAudit({
    actorId: doctorId,
    action: 'DOCTOR_SLOTS_PUBLISHED',
    resourceType: 'AppointmentSlot',
    metadata: { count: created.length, date },
    ipAddress: req.ip
  });

  res.status(201).json({ slots: created });
}

export async function getMySlots(req: Request, res: Response): Promise<void> {
  const slots = await prisma.appointmentSlot.findMany({
    where: { doctorId: req.user!.id },
    include: {
      activeAppointment: {
        include: {
          patient: { select: { id: true, fullName: true, email: true } }
        }
      }
    },
    orderBy: { startTime: 'asc' }
  });
  res.json({ slots });
}

export async function deleteSlot(req: Request, res: Response): Promise<void> {
  const slotId = String(req.params.slotId);
  const slot = await prisma.appointmentSlot.findUnique({ where: { id: slotId } });

  if (!slot || slot.doctorId !== req.user!.id) {
    throw new AppError('Appointment slot not found', 404);
  }
  if (slot.status === SlotStatus.BOOKED) {
    throw new AppError('Cannot delete a booked slot. Cancel or reschedule the appointment first.', 400);
  }

  await prisma.appointmentSlot.delete({ where: { id: slotId } });
  res.json({ message: 'Slot removed successfully' });
}

export async function getMyPatients(req: Request, res: Response): Promise<void> {
  const relationships = await prisma.patientDoctorRelationship.findMany({
    where: { doctorId: req.user!.id, status: 'ACTIVE' },
    include: {
      patient: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          profileImageUrl: true,
          patientProfile: { include: { location: true } },
          patientCaretakers: {
            where: { status: 'ACTIVE' },
            include: {
              caretaker: { select: { id: true, fullName: true, email: true } },
              permissions: true
            }
          }
        }
      }
    },
    orderBy: { updatedAt: 'desc' }
  });

  res.json({
    patients: relationships.map((r) => ({
      relationshipId: r.id,
      patientId: r.patientId,
      fullName: r.patient.fullName,
      email: r.patient.email,
      phone: r.patient.phone,
      profileImageUrl: r.patient.profileImageUrl,
      profile: r.patient.patientProfile,
      caretakers: r.patient.patientCaretakers
    }))
  });
}

export async function getMyVerification(req: Request, res: Response): Promise<void> {
  const doctor = await prisma.doctorProfile.findUnique({
    where: { userId: req.user!.id },
    include: { verification: true }
  });
  if (!doctor) {
    throw new AppError('Doctor profile not found', 404);
  }
  const effectiveVerified =
    doctor.isVerified || doctor.verification?.status === VerificationStatus.VERIFIED;
  res.json({
    isVerified: effectiveVerified,
    registrationNumber: doctor.registrationNumber,
    registrationCouncil: doctor.registrationCouncil,
    verification: doctor.verification
  });
}

export async function submitVerification(req: Request, res: Response): Promise<void> {
  const doctorId = req.user!.id;
  const { registrationNumber, issuingAuthority, documentUrl, notes } = req.body;

  const doctor = await prisma.doctorProfile.findUnique({
    where: { userId: doctorId },
    include: { verification: true }
  });
  if (!doctor) {
    throw new AppError('Doctor profile not found', 404);
  }

  const result = await prisma.$transaction(async (tx) => {
    await tx.doctorProfile.update({
      where: { id: doctor.id },
      data: {
        registrationNumber,
        registrationCouncil: issuingAuthority
      }
    });

    const verification = await tx.doctorVerification.upsert({
      where: { doctorProfileId: doctor.id },
      create: {
        doctorProfileId: doctor.id,
        registrationNumber,
        issuingAuthority,
        documentUrl: documentUrl ?? null,
        notes: notes ?? null,
        status: doctor.isVerified ? VerificationStatus.VERIFIED : VerificationStatus.PENDING
      },
      update: {
        registrationNumber,
        issuingAuthority,
        documentUrl: documentUrl ?? null,
        notes: notes ?? null,
        status: doctor.isVerified ? VerificationStatus.VERIFIED : VerificationStatus.PENDING
      }
    });

    return verification;
  });

  await logAudit({
    actorId: doctorId,
    action: 'DOCTOR_VERIFICATION_SUBMITTED',
    resourceType: 'DoctorVerification',
    resourceId: result.id,
    metadata: { registrationNumber, issuingAuthority },
    ipAddress: req.ip
  });

  res.json({
    verification: result,
    isVerified: doctor.isVerified || result.status === VerificationStatus.VERIFIED,
    message: doctor.isVerified
      ? 'Credentials updated.'
      : 'Verification details submitted and currently pending official credential review.'
  });
}
