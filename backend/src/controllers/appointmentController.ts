import { Request, Response } from 'express';
import {
  AppointmentStatus,
  Prisma,
  RelationshipStatus,
  SlotStatus,
  UserRole
} from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { assertCaretakerPermission, getActiveCaretakersForPatient } from '../services/caretakerAccessService.js';
import { createNotification } from '../services/notificationService.js';
import { logAudit } from '../utils/audit.js';

export async function bookAppointment(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const { slotId, patientId: requestedPatientId, reason } = req.body;

  let targetPatientId = actor.id;
  if (actor.role === UserRole.CARETAKER) {
    if (!requestedPatientId) {
      throw new AppError('Caretaker must specify patientId when booking an appointment', 400);
    }
    await assertCaretakerPermission(actor.id, requestedPatientId, 'manageAppointments');
    targetPatientId = requestedPatientId;
  } else if (actor.role !== UserRole.PATIENT) {
    throw new AppError('Only patients or authorised caretakers can book appointments', 403);
  }

  let appointment;
  try {
    appointment = await prisma.$transaction(
      async (tx) => {
        const slot = await tx.appointmentSlot.findUnique({
          where: { id: slotId },
          include: {
            doctor: { select: { id: true, fullName: true } }
          }
        });

        if (!slot) {
          throw new AppError('Appointment slot not found', 404);
        }
        if (slot.startTime < new Date()) {
          throw new AppError('Cannot book an appointment slot in the past', 400);
        }

        // Atomic conditional update prevents race conditions & double booking
        const updatedSlot = await tx.appointmentSlot.updateMany({
          where: {
            id: slotId,
            status: SlotStatus.AVAILABLE
          },
          data: {
            status: SlotStatus.BOOKED
          }
        });

        if (updatedSlot.count === 0) {
          throw new AppError('This slot is no longer available', 409);
        }

        const created = await tx.appointment.create({
          data: {
            slotId: slot.id,
            activeSlotId: slot.id,
            patientId: targetPatientId,
            doctorId: slot.doctorId,
            bookedById: actor.id,
            status: AppointmentStatus.PENDING,
            reason: reason ?? null
          },
          include: {
            slot: true,
            doctor: {
              select: {
                id: true,
                fullName: true,
                doctorProfile: { select: { specialization: true, hospitalName: true, isVerified: true } }
              }
            },
            patient: {
              select: { id: true, fullName: true, email: true }
            }
          }
        });

        // Ensure PatientDoctorRelationship exists
        await tx.patientDoctorRelationship.upsert({
          where: {
            patientId_doctorId: {
              patientId: targetPatientId,
              doctorId: slot.doctorId
            }
          },
          create: {
            patientId: targetPatientId,
            doctorId: slot.doctorId,
            status: RelationshipStatus.ACTIVE,
            source: 'APPOINTMENT'
          },
          update: {
            status: RelationshipStatus.ACTIVE
          }
        });

        return created;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2002' || err.code === 'P2034')) {
      throw new AppError('This slot was just booked by another user. Please choose another slot.', 409);
    }
    throw err;
  }

  await createNotification({
    userId: appointment.doctorId,
    type: 'APPOINTMENT_REQUEST',
    title: 'New Appointment Request',
    body: `${appointment.patient.fullName} requested an appointment on ${appointment.slot.startTime.toLocaleString()}.`,
    entityType: 'Appointment',
    entityId: appointment.id
  });

  await createNotification({
    userId: appointment.patientId,
    type: 'APPOINTMENT_BOOKED',
    title: 'Appointment Request Submitted',
    body: `Your appointment request with Dr. ${appointment.doctor.fullName} is pending confirmation.`,
    entityType: 'Appointment',
    entityId: appointment.id
  });

  const caretakers = await getActiveCaretakersForPatient(appointment.patientId, 'viewAppointments');
  for (const ct of caretakers) {
    if (ct.caretakerId !== actor.id) {
      await createNotification({
        userId: ct.caretakerId,
        type: 'CARETAKER_APPOINTMENT_UPDATE',
        title: `Appointment Booked for ${appointment.patient.fullName}`,
        body: `An appointment with Dr. ${appointment.doctor.fullName} was requested for ${appointment.slot.startTime.toLocaleString()}.`,
        entityType: 'Appointment',
        entityId: appointment.id
      });
    }
  }

  await logAudit({
    actorId: actor.id,
    action: 'APPOINTMENT_BOOKED',
    resourceType: 'Appointment',
    resourceId: appointment.id,
    metadata: { slotId, doctorId: appointment.doctorId, patientId: appointment.patientId },
    ipAddress: req.ip
  });

  res.status(201).json({ appointment });
}

export async function listAppointments(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const patientIdFilter =
    typeof req.query.patientId === 'string' ? req.query.patientId : undefined;

  let where: Prisma.AppointmentWhereInput;

  if (actor.role === UserRole.PATIENT) {
    where = { patientId: actor.id };
  } else if (actor.role === UserRole.DOCTOR) {
    where = {
      doctorId: actor.id,
      ...(patientIdFilter ? { patientId: patientIdFilter } : {})
    };
  } else if (actor.role === UserRole.CARETAKER) {
    const links = await prisma.caretakerPatientRelationship.findMany({
      where: {
        caretakerId: actor.id,
        status: RelationshipStatus.ACTIVE,
        permissions: { viewAppointments: true }
      },
      select: { patientId: true }
    });
    const allowedPatientIds = links.map((l) => l.patientId);
    if (patientIdFilter && !allowedPatientIds.includes(patientIdFilter)) {
      throw new AppError('Not authorised to view appointments for this patient', 403);
    }
    where = {
      patientId: { in: patientIdFilter ? [patientIdFilter] : allowedPatientIds }
    };
  } else {
    throw new AppError('Donors do not manage clinical appointments', 403);
  }

  const appointments = await prisma.appointment.findMany({
    where,
    include: {
      slot: true,
      patient: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          patientProfile: {
            select: { bloodGroup: true, age: true, gender: true, allergies: true, medicalNotes: true }
          }
        }
      },
      doctor: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          doctorProfile: {
            select: {
              specialization: true,
              qualifications: true,
              experienceYears: true,
              registrationNumber: true,
              hospitalName: true,
              clinicAddress: true,
              consultationFee: true,
              isVerified: true
            }
          }
        }
      },
      prescriptions: {
        where: { isLatest: true, status: { not: 'DRAFT' } },
        include: { items: true }
      }
    },
    orderBy: { slot: { startTime: 'asc' } }
  });

  const visibleAppointments =
    actor.role === UserRole.CARETAKER
      ? appointments.map((appointment) => ({
          ...appointment,
          patient: {
            ...appointment.patient,
            patientProfile: null
          }
        }))
      : appointments;

  res.json({ appointments: visibleAppointments });
}

export async function getAppointmentDetails(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const appointmentId = String(req.params.id);

  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      slot: true,
      patient: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          patientProfile: {
            select: { bloodGroup: true, age: true, gender: true, allergies: true, medicalNotes: true }
          }
        }
      },
      doctor: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          doctorProfile: {
            select: {
              specialization: true,
              qualifications: true,
              experienceYears: true,
              registrationNumber: true,
              hospitalName: true,
              clinicAddress: true,
              consultationFee: true,
              isVerified: true
            }
          }
        }
      },
      prescriptions: {
        where: { isLatest: true, status: { not: 'DRAFT' } },
        include: { items: true }
      }
    }
  });

  if (!appointment) {
    throw new AppError('Appointment not found', 404);
  }

  if (actor.role === UserRole.PATIENT && appointment.patientId !== actor.id) {
    throw new AppError('Not authorised to view this appointment', 403);
  } else if (actor.role === UserRole.DOCTOR && appointment.doctorId !== actor.id) {
    throw new AppError('Not authorised to view this appointment', 403);
  } else if (actor.role === UserRole.CARETAKER) {
    await assertCaretakerPermission(actor.id, appointment.patientId, 'viewAppointments');
  } else if (actor.role === UserRole.DONOR) {
    throw new AppError('Donors do not manage clinical appointments', 403);
  }

  const visibleAppointment =
    actor.role === UserRole.CARETAKER
      ? {
          ...appointment,
          patient: {
            ...appointment.patient,
            patientProfile: null
          }
        }
      : appointment;

  res.json({ appointment: visibleAppointment });
}

export async function updateAppointmentStatus(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const appointmentId = String(req.params.id);
  const { action, reason, consultationNotes, followUpDate, newSlotId } = req.body;

  const existing = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      slot: true,
      patient: { select: { id: true, fullName: true } },
      doctor: { select: { id: true, fullName: true } }
    }
  });

  if (!existing) {
    throw new AppError('Appointment not found', 404);
  }

  // Authorisation checks
  const isDoctorOwner = actor.role === UserRole.DOCTOR && existing.doctorId === actor.id;
  const isPatientOwner = actor.role === UserRole.PATIENT && existing.patientId === actor.id;
  let isAuthorisedCaretaker = false;
  if (actor.role === UserRole.CARETAKER) {
    await assertCaretakerPermission(actor.id, existing.patientId, 'manageAppointments');
    isAuthorisedCaretaker = true;
  }

  if (!isDoctorOwner && !isPatientOwner && !isAuthorisedCaretaker) {
    throw new AppError('Not authorised to modify this appointment', 403);
  }

  if (['ACCEPT', 'REJECT', 'COMPLETE'].includes(action) && !isDoctorOwner) {
    throw new AppError('Only the assigned doctor can perform this action', 403);
  }

  let updated;

  if (action === 'ACCEPT') {
    if (
      existing.status !== AppointmentStatus.PENDING &&
      existing.status !== AppointmentStatus.RESCHEDULE_REQUESTED
    ) {
      throw new AppError('Only pending or reschedule-requested appointments can be accepted', 400);
    }
    updated = await prisma.appointment.update({
      where: { id: appointmentId },
      data: { status: AppointmentStatus.CONFIRMED },
      include: { slot: true }
    });
  } else if (action === 'REJECT') {
    if (!reason) {
      throw new AppError('Rejection reason is required', 400);
    }
    updated = await prisma.$transaction(async (tx) => {
      const appt = await tx.appointment.update({
        where: { id: appointmentId },
        data: {
          status: AppointmentStatus.REJECTED,
          rejectionReason: reason,
          activeSlotId: null
        },
        include: { slot: true }
      });
      await tx.appointmentSlot.update({
        where: { id: existing.slotId },
        data: { status: SlotStatus.AVAILABLE }
      });
      return appt;
    });
  } else if (action === 'CANCEL') {
    if (
      existing.status === AppointmentStatus.COMPLETED ||
      existing.status === AppointmentStatus.CANCELLED
    ) {
      throw new AppError('Appointment is already finalised', 400);
    }
    updated = await prisma.$transaction(async (tx) => {
      const appt = await tx.appointment.update({
        where: { id: appointmentId },
        data: {
          status: AppointmentStatus.CANCELLED,
          cancellationReason: reason ?? 'Cancelled by user',
          activeSlotId: null
        },
        include: { slot: true }
      });
      await tx.appointmentSlot.update({
        where: { id: existing.slotId },
        data: { status: SlotStatus.AVAILABLE }
      });
      return appt;
    });
  } else if (action === 'COMPLETE') {
    if (
      existing.status !== AppointmentStatus.CONFIRMED &&
      existing.status !== AppointmentStatus.RESCHEDULED
    ) {
      throw new AppError('Only confirmed appointments can be marked completed', 400);
    }
    updated = await prisma.appointment.update({
      where: { id: appointmentId },
      data: {
        status: AppointmentStatus.COMPLETED,
        consultationNotes: consultationNotes ?? existing.consultationNotes,
        followUpDate: followUpDate ? new Date(followUpDate) : existing.followUpDate
      },
      include: { slot: true }
    });
  } else if (action === 'REQUEST_RESCHEDULE') {
    updated = await prisma.appointment.update({
      where: { id: appointmentId },
      data: {
        status: AppointmentStatus.RESCHEDULE_REQUESTED,
        rescheduleNote: reason ?? 'Reschedule requested'
      },
      include: { slot: true }
    });
  } else if (action === 'RESCHEDULE') {
    if (!newSlotId) {
      throw new AppError('newSlotId is required to reschedule', 400);
    }
    updated = await prisma.$transaction(
      async (tx) => {
        const targetSlot = await tx.appointmentSlot.findUnique({ where: { id: newSlotId } });
        if (!targetSlot || targetSlot.doctorId !== existing.doctorId) {
          throw new AppError('Target slot not found for this doctor', 404);
        }
        const claim = await tx.appointmentSlot.updateMany({
          where: { id: newSlotId, status: SlotStatus.AVAILABLE },
          data: { status: SlotStatus.BOOKED }
        });
        if (claim.count === 0) {
          throw new AppError('Target slot is no longer available', 409);
        }

        await tx.appointmentSlot.update({
          where: { id: existing.slotId },
          data: { status: SlotStatus.AVAILABLE }
        });

        return tx.appointment.update({
          where: { id: appointmentId },
          data: {
            slotId: newSlotId,
            activeSlotId: newSlotId,
            status: AppointmentStatus.RESCHEDULED,
            rescheduleNote: reason ?? existing.rescheduleNote
          },
          include: { slot: true }
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  } else {
    throw new AppError('Unsupported appointment action', 400);
  }

  // Notify opposite party + authorised caretakers
  const notifyUserId = isDoctorOwner ? existing.patientId : existing.doctorId;
  await createNotification({
    userId: notifyUserId,
    type: `APPOINTMENT_${action}`,
    title: `Appointment ${action.replace('_', ' ')}`,
    body: `Appointment between ${existing.patient.fullName} and Dr. ${existing.doctor.fullName} was updated to ${updated.status}.`,
    entityType: 'Appointment',
    entityId: appointmentId
  });

  const caretakers = await getActiveCaretakersForPatient(existing.patientId, 'viewAppointments');
  for (const ct of caretakers) {
    if (ct.caretakerId !== actor.id) {
      await createNotification({
        userId: ct.caretakerId,
        type: `CARETAKER_APPOINTMENT_${action}`,
        title: `Appointment Update for ${existing.patient.fullName}`,
        body: `Status changed to ${updated.status}.`,
        entityType: 'Appointment',
        entityId: appointmentId
      });
    }
  }

  await logAudit({
    actorId: actor.id,
    action: `APPOINTMENT_${action}`,
    resourceType: 'Appointment',
    resourceId: appointmentId,
    metadata: { status: updated.status },
    ipAddress: req.ip
  });

  res.json({ appointment: updated });
}
