import { Request, Response } from 'express';
import {
  AppointmentStatus,
  DoseStatus,
  MedicalRecordAccessStatus,
  PrescriptionStatus,
  RelationshipStatus,
  UserRole
} from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { getKolkataDateParts } from '../utils/timezone.js';

export async function getDashboardAnalytics(req: Request, res: Response): Promise<void> {
  const actor = req.user!;
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  if (actor.role === UserRole.PATIENT) {
    const [appointments, doses, records, prescriptions] = await Promise.all([
      prisma.appointment.findMany({
        where: { patientId: actor.id },
        include: { slot: { select: { startTime: true } } }
      }),
      prisma.medicationDose.findMany({
        where: { patientId: actor.id, scheduledFor: { gte: thirtyDaysAgo } },
        orderBy: { scheduledFor: 'asc' }
      }),
      prisma.medicalRecord.findMany({
        where: { patientId: actor.id },
        select: { category: true, createdAt: true }
      }),
      prisma.prescription.count({
        where: { patientId: actor.id, isLatest: true, status: PrescriptionStatus.ISSUED }
      })
    ]);

    const adherenceByDay = new Map<string, { date: string; taken: number; skipped: number; missed: number }>();
    for (const d of doses) {
      const day = getKolkataDateParts(d.scheduledFor).dateString;
      const entry = adherenceByDay.get(day) ?? { date: day, taken: 0, skipped: 0, missed: 0 };
      if (d.status === DoseStatus.TAKEN) entry.taken++;
      else if (d.status === DoseStatus.SKIPPED) entry.skipped++;
      else if (d.status === DoseStatus.MISSED) entry.missed++;
      adherenceByDay.set(day, entry);
    }

    const appointmentsByStatus = Object.values(AppointmentStatus)
      .map((status) => ({
        status,
        count: appointments.filter((a) => a.status === status).length
      }))
      .filter((item) => item.count > 0);

    res.json({
      role: actor.role,
      totals: {
        upcomingAppointments: appointments.filter(
          (a) =>
            (a.status === AppointmentStatus.CONFIRMED || a.status === AppointmentStatus.PENDING) &&
            a.slot.startTime >= new Date()
        ).length,
        totalAppointments: appointments.length,
        medicalRecords: records.length,
        activePrescriptions: prescriptions
      },
      adherenceSeries: Array.from(adherenceByDay.values()),
      appointmentsByStatus
    });
    return;
  }

  if (actor.role === UserRole.DOCTOR) {
    const [appointments, totalPatients, openDonorRequests, prescriptionsCount, sharedRecordsCount] =
      await Promise.all([
        prisma.appointment.findMany({
          where: { doctorId: actor.id },
          include: { slot: { select: { startTime: true } } }
        }),
        prisma.patientDoctorRelationship.count({
          where: { doctorId: actor.id, status: RelationshipStatus.ACTIVE }
        }),
        prisma.donorRequest.count({
          where: {
            OR: [
              { doctorId: actor.id },
              { createdById: actor.id },
              {
                patient: {
                  is: {
                    patientDoctors: {
                      some: { doctorId: actor.id, status: RelationshipStatus.ACTIVE }
                    }
                  }
                }
              }
            ],
            status: { in: ['PENDING', 'NOTIFYING', 'RESPONDED', 'ACCEPTED'] }
          }
        }),
        prisma.prescription.count({
          where: { doctorId: actor.id, status: { not: PrescriptionStatus.ARCHIVED } }
        }),
        prisma.medicalRecordAccess.count({
          where: {
            userId: actor.id,
            canView: true,
            status: MedicalRecordAccessStatus.APPROVED,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
          }
        })
      ]);

    const todayStr = getKolkataDateParts(new Date()).dateString;
    const consultationsByDay = new Map<string, { date: string; total: number; completed: number }>();
    for (const a of appointments) {
      const day = getKolkataDateParts(a.slot.startTime).dateString;
      const entry = consultationsByDay.get(day) ?? { date: day, total: 0, completed: 0 };
      entry.total++;
      if (a.status === AppointmentStatus.COMPLETED) entry.completed++;
      consultationsByDay.set(day, entry);
    }

    res.json({
      role: actor.role,
      totals: {
        totalPatients,
        todayAppointments: appointments.filter(
          (a) => getKolkataDateParts(a.slot.startTime).dateString === todayStr
        ).length,
        pendingRequests: appointments.filter((a) => a.status === AppointmentStatus.PENDING).length,
        completedConsultations: appointments.filter((a) => a.status === AppointmentStatus.COMPLETED)
          .length,
        openDonorRequests,
        prescriptionsCount,
        sharedRecordsCount
      },
      consultationTrend: Array.from(consultationsByDay.values()).sort((a, b) =>
        a.date.localeCompare(b.date)
      ),
      statusBreakdown: Object.values(AppointmentStatus)
        .map((status) => ({
          status,
          count: appointments.filter((a) => a.status === status).length
        }))
        .filter((s) => s.count > 0)
    });
    return;
  }

  if (actor.role === UserRole.DONOR) {
    const [responses, donations] = await Promise.all([
      prisma.donorResponse.findMany({
        where: { donorId: actor.id },
        include: { request: { select: { urgency: true, createdAt: true } } }
      }),
      prisma.donationHistory.findMany({
        where: { donorId: actor.id },
        orderBy: { donatedAt: 'asc' }
      })
    ]);

    const responseBreakdown = ['NOTIFIED', 'ACCEPTED', 'DECLINED', 'LATER', 'CONTACTED', 'COMPLETED']
      .map((status) => ({
        status,
        count: responses.filter((r) => r.status === status).length
      }))
      .filter((x) => x.count > 0);

    res.json({
      role: actor.role,
      totals: {
        incomingRequests: responses.filter((r) => r.status === 'NOTIFIED').length,
        acceptedRequests: responses.filter(
          (r) => r.status === 'ACCEPTED' || r.status === 'CONTACTED' || r.status === 'COMPLETED'
        ).length,
        totalDonations: donations.length,
        totalUnitsDonated: donations.reduce((sum, d) => sum + d.units, 0)
      },
      responseBreakdown,
      donationTimeline: donations.map((d) => ({
        date: d.donatedAt.toISOString().slice(0, 10),
        units: d.units,
        hospital: d.hospitalName
      }))
    });
    return;
  }

  // CARETAKER
  const links = await prisma.caretakerPatientRelationship.findMany({
    where: { caretakerId: actor.id, status: RelationshipStatus.ACTIVE },
    include: { permissions: true }
  });
  const patientIds = links.map((l) => l.patientId);

  const [doses, appointments, events] = await Promise.all([
    prisma.medicationDose.findMany({
      where: { patientId: { in: patientIds }, scheduledFor: { gte: thirtyDaysAgo } }
    }),
    prisma.appointment.findMany({
      where: { patientId: { in: patientIds } }
    }),
    prisma.medicationEvent.findMany({
      where: { actorId: actor.id },
      orderBy: { createdAt: 'desc' },
      take: 20
    })
  ]);

  res.json({
    role: actor.role,
    totals: {
      linkedPatients: patientIds.length,
      upcomingAppointments: appointments.filter(
        (a) => a.status === AppointmentStatus.CONFIRMED || a.status === AppointmentStatus.PENDING
      ).length,
      dosesTaken: doses.filter((d) => d.status === DoseStatus.TAKEN).length,
      dosesPending: doses.filter((d) => d.status === DoseStatus.PENDING).length,
      careActionsLogged: events.length
    },
    medicationBreakdown: [
      { status: 'TAKEN', count: doses.filter((d) => d.status === DoseStatus.TAKEN).length },
      { status: 'PENDING', count: doses.filter((d) => d.status === DoseStatus.PENDING).length },
      { status: 'SKIPPED', count: doses.filter((d) => d.status === DoseStatus.SKIPPED).length },
      { status: 'MISSED', count: doses.filter((d) => d.status === DoseStatus.MISSED).length }
    ].filter((x) => x.count > 0)
  });
}
