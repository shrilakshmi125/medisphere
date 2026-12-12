import { Request, Response } from 'express';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { getIO } from '../config/socket.js';
import { AppError } from '../middleware/errorHandler.js';
import { getActiveCaretakersForPatient } from '../services/caretakerAccessService.js';
import { createNotification } from '../services/notificationService.js';
import { logAudit } from '../utils/audit.js';

export async function listEmergencyContacts(req: Request, res: Response): Promise<void> {
  const contacts = await prisma.emergencyContact.findMany({
    where: { patientId: req.user!.id },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }]
  });
  res.json({
    contacts,
    defaultEmergencyNumber: env.defaultEmergencyNumber
  });
}

export async function addEmergencyContact(req: Request, res: Response): Promise<void> {
  const patientId = req.user!.id;
  const { name, relationship, phone, email, isPrimary, emergencyServiceNumber, instructions } =
    req.body;

  if (!name || !relationship || !phone) {
    throw new AppError('Name, relationship, and phone are required', 400);
  }

  const contact = await prisma.$transaction(async (tx) => {
    if (isPrimary) {
      await tx.emergencyContact.updateMany({
        where: { patientId },
        data: { isPrimary: false }
      });
    }
    return tx.emergencyContact.create({
      data: {
        patientId,
        name,
        relationship,
        phone,
        email: email ?? null,
        isPrimary: Boolean(isPrimary),
        emergencyServiceNumber: emergencyServiceNumber || env.defaultEmergencyNumber,
        instructions: instructions ?? null
      }
    });
  });

  res.status(201).json({ contact });
}

export async function deleteEmergencyContact(req: Request, res: Response): Promise<void> {
  const contactId = String(req.params.id);
  await prisma.emergencyContact.deleteMany({
    where: { id: contactId, patientId: req.user!.id }
  });
  res.json({ message: 'Emergency contact removed' });
}

export async function triggerSosAlert(req: Request, res: Response): Promise<void> {
  const patientId = req.user!.id;
  const { message, latitude, longitude } = req.body;

  const patient = await prisma.user.findUnique({
    where: { id: patientId },
    include: {
      patientProfile: { select: { bloodGroup: true, allergies: true } },
      emergencyContacts: { orderBy: { isPrimary: 'desc' } }
    }
  });
  if (!patient) {
    throw new AppError('Patient account not found', 404);
  }

  const caretakers = await getActiveCaretakersForPatient(patientId, 'receiveEmergencyAlerts');
  const locationText =
    latitude != null && longitude != null
      ? `Coordinates: ${Number(latitude).toFixed(5)}, ${Number(longitude).toFixed(5)}`
      : 'Location not shared';

  const alertBody = `${patient.fullName} triggered an Emergency SOS alert. ${
    message ? `Note: ${message}. ` : ''
  }${locationText}.`;

  let notifiedCaretakers = 0;
  const io = getIO();

  for (const ct of caretakers) {
    await createNotification({
      userId: ct.caretakerId,
      type: 'EMERGENCY_SOS',
      title: `EMERGENCY SOS: ${patient.fullName}`,
      body: alertBody,
      entityType: 'User',
      entityId: patientId
    });
    if (io) {
      io.to(`user:${ct.caretakerId}`).emit('emergency:sos', {
        patientId,
        patientName: patient.fullName,
        bloodGroup: patient.patientProfile?.bloodGroup ?? null,
        allergies: patient.patientProfile?.allergies ?? null,
        message: message ?? null,
        latitude: latitude ?? null,
        longitude: longitude ?? null,
        triggeredAt: new Date().toISOString()
      });
    }
    notifiedCaretakers++;
  }

  await logAudit({
    actorId: patientId,
    action: 'EMERGENCY_SOS_TRIGGERED',
    resourceType: 'User',
    resourceId: patientId,
    metadata: { notifiedCaretakers, hasCoordinates: latitude != null && longitude != null },
    ipAddress: req.ip
  });

  const primaryContact = patient.emergencyContacts[0] ?? null;

  res.json({
    sosRecorded: true,
    notifiedCaretakersCount: notifiedCaretakers,
    // Be transparent: browser/server does not place automated 911/112 PSTN phone calls
    externalEmergencyCallPlaced: false,
    recommendedEmergencyNumber:
      primaryContact?.emergencyServiceNumber ?? env.defaultEmergencyNumber,
    primaryContact,
    notice:
      notifiedCaretakers > 0
        ? `In-app SOS alerts delivered to ${notifiedCaretakers} authorised caretaker(s). Please dial emergency services directly if immediate medical response is needed.`
        : 'SOS logged. No active caretakers with emergency alert permission are linked—please dial your emergency number or primary contact directly.'
  });
}
