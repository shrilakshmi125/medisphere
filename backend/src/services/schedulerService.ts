import cron, { ScheduledTask } from 'node-cron';
import { DoseStatus, DonorRequestStatus, MedicationEventType } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { getIO } from '../config/socket.js';
import { createNotification } from './notificationService.js';
import { getActiveCaretakersForPatient } from './caretakerAccessService.js';
import { notifyDonorRequestParties } from './donorRequestNotificationService.js';
import {
  buildKolkataDateTime,
  formatKolkataTime,
  getKolkataDateParts
} from '../utils/timezone.js';

let task: ScheduledTask | null = null;

/**
 * Generates individual MedicationDose rows for active MedicationSchedules
 * using Asia/Kolkata (IST) wall-clock dates and times covering today and tomorrow.
 */
export async function syncScheduledDoses(scheduleId?: string): Promise<number> {
  const now = new Date();
  const nowIst = getKolkataDateParts(now);
  const todayStartIst = buildKolkataDateTime(nowIst.year, nowIst.monthIndex, nowIst.day, 0, 0, 0, 0);
  const windowEnd = new Date(todayStartIst.getTime() + 48 * 60 * 60 * 1000);

  const schedules = await prisma.medicationSchedule.findMany({
    where: {
      isActive: true,
      archivedAt: null,
      ...(scheduleId ? { id: scheduleId } : {}),
      startDate: { lte: windowEnd },
      OR: [{ endDate: null }, { endDate: { gte: todayStartIst } }]
    }
  });

  let createdCount = 0;

  for (const sched of schedules) {
    const schedStartIst = getKolkataDateParts(sched.startDate);
    const schedStartDayIst = buildKolkataDateTime(
      schedStartIst.year,
      schedStartIst.monthIndex,
      schedStartIst.day,
      0,
      0,
      0,
      0
    );

    for (let dayOffset = 0; dayOffset <= 1; dayOffset++) {
      const targetRef = new Date(todayStartIst.getTime() + dayOffset * 24 * 60 * 60 * 1000);
      const targetIst = getKolkataDateParts(targetRef);
      const targetDayStart = buildKolkataDateTime(
        targetIst.year,
        targetIst.monthIndex,
        targetIst.day,
        0,
        0,
        0,
        0
      );

      if (sched.endDate && targetDayStart > sched.endDate) continue;
      if (targetDayStart < schedStartDayIst) continue;

      for (const timeStr of sched.reminderTimes) {
        const [hhStr, mmStr] = timeStr.split(':');
        const hh = Number(hhStr);
        const mm = Number(mmStr);
        if (Number.isNaN(hh) || Number.isNaN(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
          continue;
        }

        const scheduledFor = buildKolkataDateTime(
          targetIst.year,
          targetIst.monthIndex,
          targetIst.day,
          hh,
          mm,
          0,
          0
        );

        if (scheduledFor < schedStartDayIst) continue;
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
 * Processes due medication doses in Asia/Kolkata, marks overdue doses MISSED,
 * emits non-duplicated persistent reminders to patients and authorised caretakers,
 * and expires old donor requests.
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
    include: {
      schedule: true,
      patient: { select: { id: true, fullName: true } }
    }
  });

  for (const dose of overdueDoses) {
    const claimed = await prisma.medicationDose.updateMany({
      where: {
        id: dose.id,
        OR: [
          { status: DoseStatus.PENDING, scheduledFor: { lt: missedCutoff } },
          { status: DoseStatus.SNOOZED, snoozedUntil: { lt: missedCutoff } }
        ]
      },
      data: { status: DoseStatus.MISSED, respondedAt: now }
    });
    if (claimed.count === 0) continue;

    await prisma.medicationEvent.create({
      data: {
        doseId: dose.id,
        patientId: dose.patientId,
        actorId: dose.patientId,
        eventType: MedicationEventType.MISSED,
        details: `Dose for ${dose.schedule.medicineName} (${dose.schedule.dosage}, ${dose.schedule.numberOfTablets} tablet(s)) marked missed after 2h window.`
      }
    });

    const timeLabel = formatKolkataTime(dose.scheduledFor);
    await createNotification({
      userId: dose.patientId,
      type: 'MEDICATION_MISSED',
      title: `Missed Dose: ${dose.schedule.medicineName}`,
      body: `Scheduled dose (${dose.schedule.dosage}, ${dose.schedule.numberOfTablets} tablet(s)) at ${timeLabel} IST was marked missed.`,
      entityType: 'MedicationDose',
      entityId: dose.id,
      dedupeKey: `med-missed:${dose.id}`
    });

    const caretakers = await getActiveCaretakersForPatient(dose.patientId, 'viewMedications');
    for (const ct of caretakers) {
      await createNotification({
        userId: ct.caretakerId,
        type: 'CARETAKER_MEDICATION_MISSED',
        title: `Missed Dose for ${dose.patient.fullName}`,
        body: `${dose.schedule.medicineName} (${dose.schedule.dosage}) scheduled for ${timeLabel} IST was missed.`,
        entityType: 'MedicationDose',
        entityId: dose.id,
        dedupeKey: `med-missed:${dose.id}:ct:${ct.caretakerId}`
      });
    }
  }

  // 2. Notify for currently due PENDING or snoozed-ready doses
  const dueDoses = await prisma.medicationDose.findMany({
    where: {
      schedule: { isActive: true, archivedAt: null },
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
  const io = getIO();
  for (const dose of dueDoses) {
    const reminderWindowKey =
      dose.status === DoseStatus.SNOOZED && dose.snoozedUntil
        ? `med-due:${dose.id}:snooze:${dose.snoozedUntil.toISOString()}`
        : `med-due:${dose.id}`;

    const existingNotif = await prisma.notification.findUnique({
      where: { dedupeKey: reminderWindowKey }
    });

    if (!existingNotif) {
      const timeLabel = formatKolkataTime(dose.scheduledFor);
      const duePayload = {
        doseId: dose.id,
        reminderKey:
          dose.status === DoseStatus.SNOOZED && dose.snoozedUntil
            ? dose.snoozedUntil.toISOString()
            : dose.scheduledFor.toISOString(),
        scheduleId: dose.scheduleId,
        patientId: dose.patientId,
        patientName: dose.patient.fullName,
        medicineName: dose.schedule.medicineName,
        dosage: dose.schedule.dosage,
        numberOfTablets: dose.schedule.numberOfTablets,
        scheduledFor: dose.scheduledFor,
        scheduledTimeIst: timeLabel,
        instructions: dose.schedule.instructions
      };

      await prisma.medicationEvent.create({
        data: {
          doseId: dose.id,
          patientId: dose.patientId,
          actorId: dose.patientId,
          eventType: MedicationEventType.REMINDER_CREATED,
          details: `Reminder triggered at ${timeLabel} IST for ${dose.schedule.medicineName} (${dose.schedule.dosage}, ${dose.schedule.numberOfTablets} tablet(s))`
        }
      });

      await createNotification({
        userId: dose.patientId,
        type: 'MEDICATION_REMINDER',
        title: `Medicine Due: ${dose.schedule.medicineName}`,
        body: `Take ${dose.schedule.numberOfTablets} tablet(s) (${dose.schedule.dosage}) scheduled at ${timeLabel} IST.${
          dose.schedule.instructions ? ` Note: ${dose.schedule.instructions}` : ''
        }`,
        entityType: 'MedicationDose',
        entityId: dose.id,
        dedupeKey: reminderWindowKey
      });

      if (io) {
        io.to(`user:${dose.patientId}`).emit('medication:due', duePayload);
      }

      // Notify authorised caretakers in real time AND via persistent notification
      const caretakers = await getActiveCaretakersForPatient(dose.patientId, 'viewMedications');
      for (const ct of caretakers) {
        await createNotification({
          userId: ct.caretakerId,
          type: 'CARETAKER_MEDICATION_REMINDER',
          title: `Medication Due for ${dose.patient.fullName}`,
          body: `${dose.schedule.medicineName} (${dose.schedule.dosage}, ${dose.schedule.numberOfTablets} tablet(s)) is due at ${timeLabel} IST.`,
          entityType: 'MedicationDose',
          entityId: dose.id,
          dedupeKey: `${reminderWindowKey}:ct:${ct.caretakerId}`
        });
        if (io) {
          io.to(`user:${ct.caretakerId}`).emit('medication:due', duePayload);
        }
      }

      dueReminders++;
    }
  }

  // 3. Expire overdue DonorRequests
  const expiredRequests = await prisma.donorRequest.updateManyAndReturn({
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
    data: { status: DonorRequestStatus.EXPIRED },
    select: { id: true, hospitalName: true }
  });
  await Promise.all(
    expiredRequests.map((request) =>
      notifyDonorRequestParties(
        request.id,
        '',
        {
          type: 'DONOR_REQUEST_EXPIRED',
          title: 'Donor Request Expired',
          body: `The donor request at ${request.hospitalName} has expired.`
        },
        true
      )
    )
  );

  return {
    dueReminders,
    missedDoses: overdueDoses.length,
    expiredDonorRequests: expiredRequests.length
  };
}

export function startScheduler() {
  if (task) return;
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
