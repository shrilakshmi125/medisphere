import { Request, Response } from 'express';
import { DoseStatus, MedicationEventType, RelationshipStatus, UserRole } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { getIO } from '../config/socket.js';
import { AppError } from '../middleware/errorHandler.js';
import { assertCaretakerPermission, getActiveCaretakersForPatient } from '../services/caretakerAccessService.js';
import { processDueJobs, syncScheduledDoses } from '../services/schedulerService.js';
import { logAudit } from '../utils/audit.js';
import {
  formatKolkataTime,
  parseKolkataDateEnd,
  parseKolkataDateStart
} from '../utils/timezone.js';

export async function createMedicationSchedule(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const body = req.body;

  let patientId = actor.id;
  if (actor.role === UserRole.CARETAKER) {
    if (!body.patientId) {
      throw new AppError('patientId is required', 400);
    }
    await assertCaretakerPermission(actor.id, body.patientId, 'viewMedications');
    patientId = body.patientId;
  } else if (actor.role !== UserRole.PATIENT) {
    throw new AppError('Only patients or authorised caretakers can add medication schedules', 403);
  }

  const startDate = parseKolkataDateStart(body.startDate);
  const endDate = body.endDate ? parseKolkataDateEnd(body.endDate) : null;
  if (endDate && endDate < startDate) {
    throw new AppError('End date cannot be before start date', 400);
  }

  const schedule = await prisma.medicationSchedule.create({
    data: {
      patientId,
      prescriptionItemId: body.prescriptionItemId ?? null,
      addedById: actor.id,
      medicineName: body.medicineName,
      dosage: body.dosage,
      numberOfTablets: Number(body.numberOfTablets ?? 1),
      frequency: body.frequency,
      startDate,
      endDate,
      reminderTimes: body.reminderTimes,
      instructions: body.instructions ?? null,
      prescribingDoctorName: body.prescribingDoctorName ?? null
    }
  });

  await syncScheduledDoses(schedule.id);

  await logAudit({
    actorId: actor.id,
    action: 'MEDICATION_SCHEDULE_CREATED',
    resourceType: 'MedicationSchedule',
    resourceId: schedule.id,
    metadata: {
      patientId,
      medicineName: schedule.medicineName,
      numberOfTablets: schedule.numberOfTablets
    },
    ipAddress: req.ip
  });

  res.status(201).json({ schedule });
}

export async function listMedicationData(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const patientIdQuery = typeof req.query.patientId === 'string' ? req.query.patientId : undefined;

  let patientIds: string[] = [];
  if (actor.role === UserRole.PATIENT) {
    patientIds = [actor.id];
  } else if (actor.role === UserRole.CARETAKER) {
    const links = await prisma.caretakerPatientRelationship.findMany({
      where: {
        caretakerId: actor.id,
        status: RelationshipStatus.ACTIVE,
        permissions: { viewMedications: true }
      },
      select: { patientId: true }
    });
    const allowed = links.map((l) => l.patientId);
    if (patientIdQuery && !allowed.includes(patientIdQuery)) {
      throw new AppError('Not authorised to view medications for this patient', 403);
    }
    patientIds = patientIdQuery ? [patientIdQuery] : allowed;
  } else {
    throw new AppError('Only patients and authorised caretakers can access medication schedules', 403);
  }

  await processDueJobs();

  const schedules = await prisma.medicationSchedule.findMany({
    where: {
      patientId: { in: patientIds },
      archivedAt: null
    },
    include: {
      addedBy: { select: { id: true, fullName: true, role: true } }
    },
    orderBy: { createdAt: 'desc' }
  });

  const doses = await prisma.medicationDose.findMany({
    where: {
      patientId: { in: patientIds }
    },
    include: {
      schedule: {
        select: {
          id: true,
          medicineName: true,
          dosage: true,
          numberOfTablets: true,
          instructions: true,
          prescribingDoctorName: true,
          archivedAt: true
        }
      },
      recordedBy: { select: { id: true, fullName: true, role: true } }
    },
    orderBy: { scheduledFor: 'desc' }
  });

  const events = await prisma.medicationEvent.findMany({
    where: { patientId: { in: patientIds } },
    include: {
      actor: { select: { id: true, fullName: true, role: true } },
      dose: {
        select: {
          scheduledFor: true,
          status: true,
          schedule: { select: { medicineName: true, dosage: true, numberOfTablets: true } }
        }
      }
    },
    orderBy: { createdAt: 'desc' },
    take: 100
  });

  const takenCount = doses.filter((d) => d.status === DoseStatus.TAKEN).length;
  const skippedCount = doses.filter((d) => d.status === DoseStatus.SKIPPED).length;
  const missedCount = doses.filter((d) => d.status === DoseStatus.MISSED).length;
  const pendingCount = doses.filter(
    (d) => d.status === DoseStatus.PENDING || d.status === DoseStatus.SNOOZED
  ).length;
  const totalScheduledDoses = doses.length;
  const decidedCount = takenCount + skippedCount + missedCount;
  const adherenceRate = decidedCount > 0 ? Math.round((takenCount / decidedCount) * 100) : null;

  res.json({
    schedules,
    doses,
    events,
    summary: {
      totalScheduledDoses,
      takenCount,
      skippedCount,
      missedCount,
      pendingCount,
      adherenceRate
    }
  });
}

export async function getDueMedicationDoses(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  let patientIds: string[] = [];

  if (actor.role === UserRole.PATIENT) {
    patientIds = [actor.id];
  } else if (actor.role === UserRole.CARETAKER) {
    const links = await prisma.caretakerPatientRelationship.findMany({
      where: {
        caretakerId: actor.id,
        status: RelationshipStatus.ACTIVE,
        permissions: { viewMedications: true }
      },
      select: { patientId: true }
    });
    patientIds = links.map((l) => l.patientId);
  } else {
    res.json({ dueDoses: [] });
    return;
  }

  if (patientIds.length === 0) {
    res.json({ dueDoses: [] });
    return;
  }

  await processDueJobs();

  const now = new Date();
  const missedCutoff = new Date(now.getTime() - 2 * 60 * 60 * 1000);

  const due = await prisma.medicationDose.findMany({
    where: {
      patientId: { in: patientIds },
      schedule: { isActive: true, archivedAt: null },
      OR: [
        { status: DoseStatus.PENDING, scheduledFor: { lte: now, gte: missedCutoff } },
        { status: DoseStatus.SNOOZED, snoozedUntil: { lte: now, gte: missedCutoff } }
      ]
    },
    include: {
      schedule: {
        select: {
          id: true,
          medicineName: true,
          dosage: true,
          numberOfTablets: true,
          instructions: true
        }
      },
      patient: { select: { id: true, fullName: true } }
    },
    orderBy: { scheduledFor: 'asc' }
  });

  res.json({
    dueDoses: due.map((d) => ({
      doseId: d.id,
      reminderKey:
        d.status === DoseStatus.SNOOZED && d.snoozedUntil
          ? d.snoozedUntil.toISOString()
          : d.scheduledFor.toISOString(),
      scheduleId: d.scheduleId,
      patientId: d.patientId,
      patientName: d.patient.fullName,
      medicineName: d.schedule.medicineName,
      dosage: d.schedule.dosage,
      numberOfTablets: d.schedule.numberOfTablets,
      scheduledFor: d.scheduledFor,
      scheduledTimeIst: formatKolkataTime(d.scheduledFor),
      instructions: d.schedule.instructions
    }))
  });
}

export async function recordDoseAction(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const doseId = String(req.params.doseId);
  const { action, snoozeMinutes, notes } = req.body;

  const dose = await prisma.medicationDose.findUnique({
    where: { id: doseId },
    include: { schedule: true }
  });
  if (!dose) {
    throw new AppError('Medication dose not found', 404);
  }

  if (actor.role === UserRole.PATIENT) {
    if (dose.patientId !== actor.id) {
      throw new AppError('Not authorised for this dose', 403);
    }
  } else if (actor.role === UserRole.CARETAKER) {
    await assertCaretakerPermission(actor.id, dose.patientId, 'recordMedicationTaken');
  } else {
    throw new AppError('Not authorised to update medication doses', 403);
  }

  // Duplicate submission guard
  if (
    dose.status === DoseStatus.TAKEN ||
    (dose.status === DoseStatus.SKIPPED && action === 'SKIPPED') ||
    (dose.status === DoseStatus.MISSED && action === 'MISSED')
  ) {
    throw new AppError(`This dose has already been recorded as ${dose.status}`, 409);
  }

  const now = new Date();
  let newStatus: DoseStatus;
  let eventType: MedicationEventType;
  let snoozedUntil: Date | null = null;

  if (action === 'TAKEN') {
    newStatus = DoseStatus.TAKEN;
    eventType = MedicationEventType.TAKEN;
  } else if (action === 'MISSED') {
    newStatus = DoseStatus.MISSED;
    eventType = MedicationEventType.MISSED;
  } else if (action === 'SKIPPED') {
    newStatus = DoseStatus.SKIPPED;
    eventType = MedicationEventType.SKIPPED;
  } else if (action === 'SNOOZED') {
    newStatus = DoseStatus.SNOOZED;
    eventType = MedicationEventType.SNOOZED;
    snoozedUntil = new Date(now.getTime() + (snoozeMinutes ?? 15) * 60 * 1000);
  } else {
    throw new AppError('Unsupported dose action', 400);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const claimed = await tx.medicationDose.updateMany({
      where: {
        id: doseId,
        status: { in: [DoseStatus.PENDING, DoseStatus.SNOOZED] }
      },
      data: {
        status: newStatus,
        respondedAt: now,
        snoozedUntil,
        recordedById: actor.id,
        notes: notes ?? null
      }
    });

    if (claimed.count === 0) {
      throw new AppError('This dose has already been recorded', 409);
    }

    const updatedDose = await tx.medicationDose.findUniqueOrThrow({
      where: { id: doseId },
      include: {
        schedule: true,
        recordedBy: { select: { id: true, fullName: true, role: true } }
      }
    });

    await tx.medicationEvent.create({
      data: {
        doseId,
        patientId: dose.patientId,
        actorId: actor.id,
        eventType,
        details: `${actor.fullName} marked ${dose.schedule.medicineName} (${dose.schedule.numberOfTablets} tablet(s)) as ${action}${
          snoozedUntil ? ` until ${formatKolkataTime(snoozedUntil)} IST` : ''
        }.`
      }
    });

    return updatedDose;
  });

  // Synchronize patient & linked caretakers in real time
  const io = getIO();
  if (io) {
    const syncPayload = { doseId, patientId: dose.patientId, status: updated.status };
    io.to(`user:${dose.patientId}`).emit('medication:updated', syncPayload);
    const caretakers = await getActiveCaretakersForPatient(dose.patientId, 'viewMedications');
    for (const ct of caretakers) {
      io.to(`user:${ct.caretakerId}`).emit('medication:updated', syncPayload);
    }
  }

  res.json({ dose: updated });
}

export async function toggleScheduleStatus(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const scheduleId = String(req.params.id);
  const schedule = await prisma.medicationSchedule.findUnique({ where: { id: scheduleId } });
  if (!schedule || schedule.archivedAt) {
    throw new AppError('Medication schedule not found', 404);
  }

  if (actor.role === UserRole.PATIENT) {
    if (schedule.patientId !== actor.id) {
      throw new AppError('Medication schedule not found', 404);
    }
  } else if (actor.role === UserRole.CARETAKER) {
    await assertCaretakerPermission(actor.id, schedule.patientId, 'recordMedicationTaken');
  } else {
    throw new AppError('Not authorised to modify medication schedule', 403);
  }

  const updated = await prisma.medicationSchedule.update({
    where: { id: scheduleId },
    data: { isActive: !schedule.isActive }
  });
  res.json({ schedule: updated });
}

export async function deleteMedicationSchedule(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const scheduleId = String(req.params.id);
  const schedule = await prisma.medicationSchedule.findUnique({ where: { id: scheduleId } });
  if (!schedule || schedule.archivedAt) {
    throw new AppError('Medication schedule not found', 404);
  }

  if (actor.role === UserRole.PATIENT) {
    if (schedule.patientId !== actor.id) {
      throw new AppError('Medication schedule not found', 404);
    }
  } else if (actor.role === UserRole.CARETAKER) {
    await assertCaretakerPermission(actor.id, schedule.patientId, 'recordMedicationTaken');
  } else {
    throw new AppError('Not authorised to delete medication schedule', 403);
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.medicationSchedule.update({
      where: { id: scheduleId },
      data: { isActive: false, archivedAt: now }
    });

    // Remove only future unrecorded doses; preserve all historical TAKEN/MISSED/SKIPPED records
    await tx.medicationDose.deleteMany({
      where: {
        scheduleId,
        status: { in: [DoseStatus.PENDING, DoseStatus.SNOOZED] },
        scheduledFor: { gt: now }
      }
    });
  });

  await logAudit({
    actorId: actor.id,
    action: 'MEDICATION_SCHEDULE_ARCHIVED',
    resourceType: 'MedicationSchedule',
    resourceId: scheduleId,
    metadata: { patientId: schedule.patientId, medicineName: schedule.medicineName },
    ipAddress: req.ip
  });

  res.json({ message: 'Medication schedule removed; historical dose logs preserved.' });
}
