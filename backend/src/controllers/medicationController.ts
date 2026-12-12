import { Request, Response } from 'express';
import { DoseStatus, MedicationEventType, RelationshipStatus, UserRole } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { assertCaretakerPermission } from '../services/caretakerAccessService.js';
import { processDueJobs, syncScheduledDoses } from '../services/schedulerService.js';
import { logAudit } from '../utils/audit.js';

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

  const schedule = await prisma.medicationSchedule.create({
    data: {
      patientId,
      prescriptionItemId: body.prescriptionItemId ?? null,
      addedById: actor.id,
      medicineName: body.medicineName,
      dosage: body.dosage,
      frequency: body.frequency,
      startDate: new Date(body.startDate),
      endDate: body.endDate ? new Date(body.endDate) : null,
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
    metadata: { patientId, medicineName: schedule.medicineName },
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

  // Ensure doses are generated & due reminders processed cleanly on load
  await processDueJobs();

  const schedules = await prisma.medicationSchedule.findMany({
    where: { patientId: { in: patientIds } },
    orderBy: { createdAt: 'desc' }
  });

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const doses = await prisma.medicationDose.findMany({
    where: {
      patientId: { in: patientIds },
      scheduledFor: { gte: thirtyDaysAgo }
    },
    include: {
      schedule: {
        select: { medicineName: true, dosage: true, instructions: true, prescribingDoctorName: true }
      }
    },
    orderBy: { scheduledFor: 'desc' }
  });

  const events = await prisma.medicationEvent.findMany({
    where: { patientId: { in: patientIds } },
    orderBy: { createdAt: 'desc' },
    take: 50
  });

  const takenCount = doses.filter((d) => d.status === DoseStatus.TAKEN).length;
  const skippedCount = doses.filter((d) => d.status === DoseStatus.SKIPPED).length;
  const missedCount = doses.filter((d) => d.status === DoseStatus.MISSED).length;
  const pendingCount = doses.filter(
    (d) => d.status === DoseStatus.PENDING || d.status === DoseStatus.SNOOZED
  ).length;
  const decidedCount = takenCount + skippedCount + missedCount;
  const adherenceRate = decidedCount > 0 ? Math.round((takenCount / decidedCount) * 100) : null;

  res.json({
    schedules,
    doses,
    events,
    summary: {
      takenCount,
      skippedCount,
      missedCount,
      pendingCount,
      adherenceRate
    }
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

  const now = new Date();
  let newStatus: DoseStatus;
  let eventType: MedicationEventType;
  let snoozedUntil: Date | null = null;

  if (action === 'TAKEN') {
    newStatus = DoseStatus.TAKEN;
    eventType = MedicationEventType.TAKEN;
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
    const updatedDose = await tx.medicationDose.update({
      where: { id: doseId },
      data: {
        status: newStatus,
        respondedAt: now,
        snoozedUntil,
        recordedById: actor.id,
        notes: notes ?? null
      },
      include: { schedule: true }
    });

    await tx.medicationEvent.create({
      data: {
        doseId,
        patientId: dose.patientId,
        actorId: actor.id,
        eventType,
        details: `${actor.fullName} marked ${dose.schedule.medicineName} as ${action}${
          snoozedUntil ? ` until ${snoozedUntil.toLocaleTimeString()}` : ''
        }.`
      }
    });

    return updatedDose;
  });

  res.json({ dose: updated });
}

export async function toggleScheduleStatus(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const scheduleId = String(req.params.id);
  const schedule = await prisma.medicationSchedule.findUnique({ where: { id: scheduleId } });
  if (!schedule || schedule.patientId !== actor.id) {
    throw new AppError('Medication schedule not found', 404);
  }

  const updated = await prisma.medicationSchedule.update({
    where: { id: scheduleId },
    data: { isActive: !schedule.isActive }
  });
  res.json({ schedule: updated });
}
