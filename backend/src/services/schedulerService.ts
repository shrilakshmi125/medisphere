import cron, { ScheduledTask } from 'node-cron';
import { DoseStatus, DonorRequestStatus, MedicationEventType } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { getIO } from '../config/socket.js';
import { createNotification } from './notificationService.js';
import { getActiveCaretakersForPatient } from './caretakerAccessService.js';

let task: ScheduledTask | null = null;

/**
 * Generates individual MedicationDose rows for active MedicationSchedules
 * covering today and tomorrow so reminders persist across restarts.
 */
export async function syncScheduledDoses(scheduleId?: string): Promise<number> {
  const now = new Date();
  const windowEnd = new Date(now.getTime() + 48 * 60 * 60 * 1000);

  const schedules = await prisma.medicationSchedule.findMany({
    where: {
      isActive: true,
      ...(scheduleId ? { id: scheduleId } : {}),
      startDate: { lte: windowEnd },
      OR: [{ endDate: null }, { endDate: { gte: new Date(now.getFullYear(), now.getMonth(), now.getDate()) } }]
    }
  });

  let createdCount = 0;

  for (const sched of schedules) {
    for (let dayOffset = 0; dayOffset <= 1; dayOffset++) {
      const targetDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset);
      if (sched.endDate && targetDay > sched.endDate) continue;

      const schedStartDay = new Date(
        sched.startDate.getFullYear(),
        sched.startDate.getMonth(),
        sched.startDate.getDate()
      );
      if (targetDay < schedStartDay) continue;

      for (const timeStr of sched.reminderTimes) {
        const [hhStr, mmStr] = timeStr.split(':');
        const hh = Number(hhStr);
        const mm = Number(mmStr);
        if (Number.isNaN(hh) || Number.isNaN(mm)) continue;

        const scheduledFor = new Date(
          targetDay.getFullYear(),
          targetDay.getMonth(),
          targetDay.getDate(),
          hh,
          mm,
          0,
          0
        );

        if (scheduledFor < sched.startDate) continue;
        if (sched.endDate && scheduledFor > sched.endDate) continue;

        const existing = await prisma.medicationDose.findUnique({
          where: {
            scheduleId_scheduledFor: {
              scheduleId: sched.id,
              scheduledFor
            }
          }
        });

        if (!existing) {
          await prisma.medicationDose.create({
            data: {
              scheduleId: sched.id,
              patientId: sched.patientId,
              scheduledFor,
              status: DoseStatus.PENDING
            }
          });
          createdCount++;
        }
      }
    }
  }

  return createdCount;
}

/**
 * Processes due medication doses, marks overdue doses MISSED,
 * emits non-duplicated persistent reminders, and expires old donor requests.
 */
export async function processDueJobs(): Promise<{
  dueReminders: number;
  missedDoses: number;
  expiredDonorRequests: number;
}> {
  await syncScheduledDoses();

  const now = new Date();
  const missedCutoff = new Date(now.getTime() - 2 * 60 * 60 * 1000); // 2 hours past due

  // 1. Mark overdue PENDING or expired SNOOZED doses as MISSED
  const overdueDoses = await prisma.medicationDose.findMany({
    where: {
      OR: [
        { status: DoseStatus.PENDING, scheduledFor: { lt: missedCutoff } },
        {
          status: DoseStatus.SNOOZED,
          snoozedUntil: { lt: missedCutoff }
        }
      ]
    },
    include: { schedule: true }
  });

  for (const dose of overdueDoses) {
    await prisma.$transaction([
      prisma.medicationDose.update({
        where: { id: dose.id },
        data: { status: DoseStatus.MISSED, respondedAt: now }
      }),
      prisma.medicationEvent.create({
        data: {
          doseId: dose.id,
          patientId: dose.patientId,
          actorId: dose.patientId,
          eventType: MedicationEventType.MISSED,
          details: `Dose for ${dose.schedule.medicineName} (${dose.schedule.dosage}) marked missed after 2h window.`
        }
      })
    ]);

    await createNotification({
      userId: dose.patientId,
      type: 'MEDICATION_MISSED',
      title: `Missed Dose: ${dose.schedule.medicineName}`,
      body: `Scheduled dose (${dose.schedule.dosage}) at ${dose.scheduledFor.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit'
      })} was marked missed.`,
      entityType: 'MedicationDose',
      entityId: dose.id,
      dedupeKey: `med-missed:${dose.id}`
    });
  }

  // 2. Notify for currently due PENDING or snoozed-ready doses
  const dueDoses = await prisma.medicationDose.findMany({
    where: {
      OR: [
        {
          status: DoseStatus.PENDING,
          scheduledFor: { lte: now, gte: missedCutoff }
        },
        {
          status: DoseStatus.SNOOZED,
          snoozedUntil: { lte: now, gte: missedCutoff }
        }
      ]
    },
    include: {
      schedule: true,
      patient: { select: { id: true, fullName: true } }
    }
  });

  let dueReminders = 0;
  for (const dose of dueDoses) {
    const reminderWindowKey =
      dose.status === DoseStatus.SNOOZED && dose.snoozedUntil
        ? `med-due:${dose.id}:snooze:${dose.snoozedUntil.toISOString()}`
        : `med-due:${dose.id}`;

    const existingNotif = await prisma.notification.findUnique({
      where: { dedupeKey: reminderWindowKey }
    });

    if (!existingNotif) {
      await prisma.medicationEvent.create({
        data: {
          doseId: dose.id,
          patientId: dose.patientId,
          actorId: dose.patientId,
          eventType: MedicationEventType.REMINDER_CREATED,
          details: `Reminder triggered for ${dose.schedule.medicineName} (${dose.schedule.dosage})`
        }
      });

      await createNotification({
        userId: dose.patientId,
        type: 'MEDICATION_REMINDER',
        title: `Medicine Due: ${dose.schedule.medicineName}`,
        body: `Take ${dose.schedule.dosage} as prescribed.${
          dose.schedule.instructions ? ` Note: ${dose.schedule.instructions}` : ''
        }`,
        entityType: 'MedicationDose',
        entityId: dose.id,
        dedupeKey: reminderWindowKey
      });

      const io = getIO();
      if (io) {
        io.to(`user:${dose.patientId}`).emit('medication:due', {
          doseId: dose.id,
          scheduleId: dose.scheduleId,
          medicineName: dose.schedule.medicineName,
          dosage: dose.schedule.dosage,
          scheduledFor: dose.scheduledFor,
          instructions: dose.schedule.instructions
        });
      }

      // Notify authorised caretakers
      const caretakers = await getActiveCaretakersForPatient(dose.patientId, 'viewMedications');
      for (const ct of caretakers) {
        await createNotification({
          userId: ct.caretakerId,
          type: 'CARETAKER_MEDICATION_REMINDER',
          title: `Medication Due for ${dose.patient.fullName}`,
          body: `${dose.schedule.medicineName} (${dose.schedule.dosage}) is due now.`,
          entityType: 'MedicationDose',
          entityId: dose.id,
          dedupeKey: `${reminderWindowKey}:ct:${ct.caretakerId}`
        });
      }

      dueReminders++;
    }
  }

  // 3. Expire overdue DonorRequests
  const expiredRes = await prisma.donorRequest.updateMany({
    where: {
      expiresAt: { lt: now },
      status: {
        in: [
          DonorRequestStatus.PENDING,
          DonorRequestStatus.NOTIFYING,
          DonorRequestStatus.RESPONDED
        ]
      }
    },
    data: { status: DonorRequestStatus.EXPIRED }
  });

  return {
    dueReminders,
    missedDoses: overdueDoses.length,
    expiredDonorRequests: expiredRes.count
  };
}

export function startScheduler() {
  if (task) return;
  // Run once shortly after startup to recover any missed/due items, then every minute
  void processDueJobs().catch((err) => console.error('[scheduler] Startup recovery error:', err));
  task = cron.schedule('* * * * *', () => {
    void processDueJobs().catch((err) => console.error('[scheduler] Cron tick error:', err));
  });
}

export function stopScheduler() {
  if (task) {
    task.stop();
    task = null;
  }
}
