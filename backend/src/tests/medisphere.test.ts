import { execSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { getKolkataDateParts } from '../utils/timezone.js';

const TEST_PORT = 5434;
const TEST_DB_URL = `postgresql://postgres:postgres@localhost:${TEST_PORT}/medisphere_test?schema=public`;
const TEST_PG_DIR = path.resolve(process.cwd(), '.pgdata-test');
const TEST_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads-test');

let pg: EmbeddedPostgres;
let app: Express;
let prisma: typeof import('../config/prisma.js')['prisma'];
let processDueJobs: typeof import('../services/schedulerService.js')['processDueJobs'];

describe('MediSphere Full-Stack Integration Suite (PostgreSQL)', () => {
  let patientToken = '';
  let patient2Token = '';
  let doctorToken = '';
  let donorToken = '';
  let donorPrivateToken = '';
  let caretakerToken = '';

  let patientId = '';
  let doctorId = '';
  let donorId = '';
  let donorPrivateId = '';
  let caretakerId = '';

  let slotId1 = '';
  let slotId2 = '';
  let appointmentId = '';
  let recordId = '';
  let caretakerRelId = '';
  let donorRequestId = '';
  let privateDonorRequestId = '';
  let prescriptionIdV1 = '';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DEMO_DOCTOR_PLEDGE_ACCESS = 'false';
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.UPLOAD_DIR = TEST_UPLOAD_DIR;
    process.env.BCRYPT_ROUNDS = '6';

    await fs.rm(TEST_PG_DIR, { recursive: true, force: true });
    await fs.rm(TEST_UPLOAD_DIR, { recursive: true, force: true });

    pg = new EmbeddedPostgres({
      databaseDir: TEST_PG_DIR,
      user: 'postgres',
      password: 'postgres',
      port: TEST_PORT,
      persistent: false
    });
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('medisphere_test');

    execSync('npx prisma db push --skip-generate', {
      stdio: 'inherit',
      env: { ...process.env, DATABASE_URL: TEST_DB_URL }
    });

    const appMod = await import('../app.js');
    const prismaMod = await import('../config/prisma.js');
    const schedMod = await import('../services/schedulerService.js');
    app = appMod.createApp();
    prisma = prismaMod.prisma;
    processDueJobs = schedMod.processDueJobs;
    await prisma.$connect();
  }, 60000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    if (pg) await pg.stop();
    await fs.rm(TEST_PG_DIR, { recursive: true, force: true });
    await fs.rm(TEST_UPLOAD_DIR, { recursive: true, force: true });
  }, 30000);

  it('registers all four roles and enforces doctor unverified status by default', async () => {
    const p1 = await request(app).post('/api/auth/register').send({
      role: 'PATIENT',
      fullName: 'Aarav Sharma',
      email: 'patient1@test.local',
      phone: '9876543210',
      password: 'Password123',
      age: 32,
      bloodGroup: 'A_POS',
      location: { address: 'Indiranagar', city: 'Bengaluru' },
      emergencyContact: { name: 'Meera Sharma', relationship: 'Spouse', phone: '9876500000' }
    });
    expect(p1.status).toBe(201);
    patientToken = p1.body.accessToken;
    patientId = p1.body.user.id;

    const p2 = await request(app).post('/api/auth/register').send({
      role: 'PATIENT',
      fullName: 'Riya Verma',
      email: 'patient2@test.local',
      phone: '9876543219',
      password: 'Password123',
      bloodGroup: 'B_POS'
    });
    expect(p2.status).toBe(201);
    patient2Token = p2.body.accessToken;

    const doc = await request(app).post('/api/auth/register').send({
      role: 'DOCTOR',
      fullName: 'Kavya Nair',
      email: 'doctor@test.local',
      phone: '9811112222',
      password: 'Password123',
      specialization: 'Cardiology',
      qualifications: 'MBBS, MD',
      experienceYears: 10,
      registrationNumber: 'KMC-99887',
      hospitalName: 'City Heart Institute',
      consultationFee: 700,
      location: { address: 'MG Road', city: 'Bengaluru' }
    });
    expect(doc.status).toBe(201);
    doctorToken = doc.body.accessToken;
    doctorId = doc.body.user.id;

    // Verify doctor is NOT marked verified automatically
    const docMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(docMe.body.user.doctorProfile.isVerified).toBe(false);

    const don = await request(app).post('/api/auth/register').send({
      role: 'DONOR',
      fullName: 'Vikram Rao',
      email: 'donor@test.local',
      phone: '9822223333',
      password: 'Password123',
      bloodGroup: 'O_NEG',
      donationType: 'BOTH',
      isAvailable: true,
      preferredContact: 'PHONE',
      allowPhoneSharing: true,
      consentBloodDonation: true,
      consentOrganInterest: true,
      location: { address: 'Koramangala', city: 'Bengaluru' }
    });
    expect(don.status).toBe(201);
    donorToken = don.body.accessToken;
    donorId = don.body.user.id;

    const donPrivate = await request(app).post('/api/auth/register').send({
      role: 'DONOR',
      fullName: 'Sita Menon',
      email: 'donor2@test.local',
      phone: '9899998888',
      password: 'Password123',
      bloodGroup: 'O_POS',
      donationType: 'BLOOD',
      isAvailable: true,
      preferredContact: 'IN_APP',
      allowPhoneSharing: false,
      consentBloodDonation: true
    });
    expect(donPrivate.status).toBe(201);
    donorPrivateToken = donPrivate.body.accessToken;
    donorPrivateId = donPrivate.body.user.id;

    const ct = await request(app).post('/api/auth/register').send({
      role: 'CARETAKER',
      fullName: 'Ananya Sharma',
      email: 'caretaker@test.local',
      phone: '9833334444',
      password: 'Password123',
      defaultRelationship: 'Sister'
    });
    expect(ct.status).toBe(201);
    caretakerToken = ct.body.accessToken;
    caretakerId = ct.body.user.id;
  });

  it('labels demo doctor pledge access without weakening production verification', async () => {
    const { env } = await import('../config/env.js');
    const originalDemoAccess = env.demoDoctorPledgeAccess;
    const originalProductionMode = env.isProd;
    try {
      const denied = await request(app)
        .get('/api/donors/organ-pledges')
        .set('Authorization', `Bearer ${doctorToken}`);
      expect(denied.status).toBe(403);

      env.demoDoctorPledgeAccess = true;
      env.isProd = true;
      const productionDenied = await request(app)
        .get('/api/donors/organ-pledges')
        .set('Authorization', `Bearer ${doctorToken}`);
      expect(productionDenied.status).toBe(403);

      env.isProd = false;
      const demoAccess = await request(app)
        .get('/api/donors/organ-pledges')
        .set('Authorization', `Bearer ${doctorToken}`);
      expect(demoAccess.status).toBe(200);
      expect(demoAccess.body.demoAccess).toBe(true);
      expect(demoAccess.body.notice).toContain('not officially verified');
    } finally {
      env.demoDoctorPledgeAccess = originalDemoAccess;
      env.isProd = originalProductionMode;
    }
  });

  it('enforces login, logout, protected routes, and blocks role escalation', async () => {
    const unauth = await request(app).get('/api/appointments');
    expect(unauth.status).toBe(401);

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'patient1@test.local',
      password: 'Password123'
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.accessToken).toBeTruthy();
    expect(loginRes.body.refreshToken).toBeTruthy();

    // Patient cannot access doctor-only slot publishing
    const forbiddenSlot = await request(app)
      .post('/api/doctors/me/slots')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ date: '2027-05-10', startTime: '09:00', endTime: '10:00', durationMins: 30 });
    expect(forbiddenSlot.status).toBe(403);

    // Patient cannot escalate role via profile update
    const escalate = await request(app)
      .patch('/api/auth/profile')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ role: 'DOCTOR', fullName: 'Hack Attempt' });
    expect(escalate.status).toBe(403);

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .send({ refreshToken: loginRes.body.refreshToken });
    expect(logoutRes.status).toBe(200);

    // Revoked refresh token cannot be reused
    const reuse = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: loginRes.body.refreshToken });
    expect(reuse.status).toBe(401);
  });

  it('publishes non-overlapping doctor slots, prevents double booking under concurrency, and releases cancelled slots', async () => {
    const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const pub = await request(app)
      .post('/api/doctors/me/slots')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ date: futureDate, startTime: '10:00', endTime: '11:00', durationMins: 30 });
    expect(pub.status).toBe(201);
    expect(pub.body.slots).toHaveLength(2);
    slotId1 = pub.body.slots[0].id;
    slotId2 = pub.body.slots[1].id;

    // Overlapping slot creation must fail with 409
    const overlap = await request(app)
      .post('/api/doctors/me/slots')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ date: futureDate, startTime: '10:15', endTime: '10:45', durationMins: 30 });
    expect(overlap.status).toBe(409);

    // Simultaneous booking attempt on slotId1: exactly 1 succeeds (201) and 1 fails (409)
    const [b1, b2] = await Promise.all([
      request(app)
        .post('/api/appointments')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ slotId: slotId1, reason: 'Chest checkup' }),
      request(app)
        .post('/api/appointments')
        .set('Authorization', `Bearer ${patient2Token}`)
        .send({ slotId: slotId1, reason: 'Simultaneous attempt' })
    ]);

    const statuses = [b1.status, b2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winner = b1.status === 201 ? b1 : b2;
    const winnerToken = b1.status === 201 ? patientToken : patient2Token;
    const cancelRes = await request(app)
      .patch(`/api/appointments/${winner.body.appointment.id}`)
      .set('Authorization', `Bearer ${winnerToken}`)
      .send({ action: 'CANCEL', reason: 'Rescheduling' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.appointment.status).toBe('CANCELLED');

    // Released slotId1 can now be booked by patient1
    const rebook = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ slotId: slotId1, reason: 'Rebooked checkup' });
    expect(rebook.status).toBe(201);
    appointmentId = rebook.body.appointment.id;

    const patientDetails = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${patientToken}`);
    expect(patientDetails.status).toBe(200);
    expect(patientDetails.body.appointment.doctor.fullName).toBe('Kavya Nair');
    expect(patientDetails.body.appointment.slot.startTime).toBeTruthy();

    const doctorDetails = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(doctorDetails.status).toBe(200);
    expect(doctorDetails.body.appointment.patient.phone).toBe('9876543210');
    expect(doctorDetails.body.appointment.patient.patientProfile.bloodGroup).toBe('A_POS');

    const accept = await request(app)
      .patch(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ action: 'ACCEPT' });
    expect(accept.status).toBe(200);
    expect(accept.body.appointment.status).toBe('CONFIRMED');

    const complete = await request(app)
      .patch(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ action: 'COMPLETE', consultationNotes: 'Vitals stable.' });
    expect(complete.status).toBe(200);
    expect(complete.body.appointment.status).toBe('COMPLETED');
  });

  it('creates versioned prescriptions without overwriting history', async () => {
    const rx1 = await request(app)
      .post('/api/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        appointmentId,
        diagnosis: 'Mild hypertension',
        items: [
          {
            medicineName: 'Amlodipine',
            dosage: '5mg',
            frequency: 'Once daily',
            durationDays: 30,
            reminderTimes: ['08:00']
          }
        ]
      });
    expect(rx1.status).toBe(201);
    expect(rx1.body.prescription.version).toBe(1);
    prescriptionIdV1 = rx1.body.prescription.id;

    const rx2 = await request(app)
      .post('/api/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        parentPrescriptionId: prescriptionIdV1,
        diagnosis: 'Adjusted dose',
        items: [
          {
            medicineName: 'Amlodipine',
            dosage: '10mg',
            frequency: 'Once daily',
            durationDays: 30,
            reminderTimes: ['08:00']
          }
        ]
      });
    expect(rx2.status).toBe(201);
    expect(rx2.body.prescription.version).toBe(2);

    const list = await request(app)
      .get('/api/prescriptions')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(list.body.prescriptions.length).toBe(2);
    expect(list.body.prescriptions.some((p: { version: number; isLatest: boolean }) => p.version === 1 && !p.isLatest)).toBe(true);
    expect(list.body.prescriptions.some((p: { version: number; isLatest: boolean }) => p.version === 2 && p.isLatest)).toBe(true);
  });

  it('uploads, views, shares, and protects medical records from unauthorised access', async () => {
    const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
    const upload = await request(app)
      .post('/api/records')
      .set('Authorization', `Bearer ${patientToken}`)
      .field('title', 'Lipid Profile')
      .field('category', 'LAB_REPORT')
      .attach('file', fakePdf, { filename: 'lipid.pdf', contentType: 'application/pdf' });

    expect(upload.status).toBe(201);
    recordId = upload.body.record.id;

    // Patient can view actual file bytes
    const viewOwner = await request(app)
      .get(`/api/records/${recordId}/file`)
      .set('Authorization', `Bearer ${patientToken}`);
    expect(viewOwner.status).toBe(200);
    expect(viewOwner.headers['content-type']).toContain('application/pdf');
    expect(viewOwner.body.toString()).toContain('%PDF-1.4');

    // Another patient & ungranted doctor & donor are blocked (403)
    const unauthPatient = await request(app)
      .get(`/api/records/${recordId}/file`)
      .set('Authorization', `Bearer ${patient2Token}`);
    expect(unauthPatient.status).toBe(403);

    const unauthDoc = await request(app)
      .get(`/api/records/${recordId}/file`)
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(unauthDoc.status).toBe(403);

    const unauthDonor = await request(app)
      .get(`/api/records/${recordId}/file`)
      .set('Authorization', `Bearer ${donorToken}`);
    expect(unauthDonor.status).toBe(403);

    const requestAccess = await request(app)
      .post(`/api/records/${recordId}/access/request`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ reason: 'Need to review the reported lipid values during follow-up.' });
    expect(requestAccess.status).toBe(201);
    const deniedList = await request(app)
      .get(`/api/records?patientId=${patientId}`)
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(deniedList.body.records).toHaveLength(0);

    const pendingHistory = await request(app)
      .get('/api/records/access/requests')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(pendingHistory.body.requests[0].status).toBe('PENDING');
    expect(pendingHistory.body.requests[0].reason).toContain('lipid values');

    const approveRequest = await request(app)
      .patch(`/api/records/${recordId}/access`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        targetUserId: doctorId,
        canView: true,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      });
    expect(approveRequest.status).toBe(200);
    expect(approveRequest.body.access.status).toBe('APPROVED');
    await prisma.medicalRecordAccess.update({
      where: { id: approveRequest.body.access.id },
      data: { expiresAt: new Date(Date.now() - 1000) }
    });
    const expiredList = await request(app)
      .get('/api/records/access/requests')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(expiredList.body.requests[0].status).toBe('EXPIRED');

    // Grant access to doctor -> doctor can view; revoke -> doctor blocked again
    const grant = await request(app)
      .patch(`/api/records/${recordId}/access`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ targetUserId: doctorId, canView: true });
    expect(grant.status).toBe(200);

    const authDoc = await request(app)
      .get(`/api/records/${recordId}/file`)
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(authDoc.status).toBe(200);

    const revoke = await request(app)
      .patch(`/api/records/${recordId}/access`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ targetUserId: doctorId, canView: false });
    expect(revoke.status).toBe(200);

    const blockedAfterRevoke = await request(app)
      .get(`/api/records/${recordId}/file`)
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(blockedAfterRevoke.status).toBe(403);
  });

  it('manages medication doses, TAKEN/SKIPPED/SNOOZED actions, and persistent due/missed recovery', async () => {
    const today = getKolkataDateParts(new Date()).dateString;
    const pastTime = new Date(Date.now() - 10 * 60 * 1000); // 10 mins ago -> due now
    const pastIst = getKolkataDateParts(pastTime);
    const hh = String(pastIst.hour).padStart(2, '0');
    const mm = String(pastIst.minute).padStart(2, '0');

    const schedRes = await request(app)
      .post('/api/medications/schedules')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        medicineName: 'Metformin',
        dosage: '500mg',
        numberOfTablets: 2,
        frequency: 'Daily',
        startDate: today,
        reminderTimes: [`${hh}:${mm}`, '23:55'],
        instructions: 'After breakfast'
      });
    expect(schedRes.status).toBe(201);
    expect(schedRes.body.schedule.numberOfTablets).toBe(2);

    // Run scheduler twice -> triggers due reminder once without duplicates
    const run1 = await processDueJobs();
    const run2 = await processDueJobs();
    expect(run1.dueReminders).toBeGreaterThanOrEqual(1);
    expect(run2.dueReminders).toBe(0);

    const medData = await request(app)
      .get('/api/medications')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(medData.status).toBe(200);
    expect(medData.body.doses.length).toBeGreaterThanOrEqual(1);

    const dose1 = medData.body.doses[0];
    const snooze = await request(app)
      .post(`/api/medications/doses/${dose1.id}/action`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ action: 'SNOOZED', snoozeMinutes: 15 });
    expect(snooze.status).toBe(200);
    expect(snooze.body.dose.status).toBe('SNOOZED');

    const taken = await request(app)
      .post(`/api/medications/doses/${dose1.id}/action`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ action: 'TAKEN' });
    expect(taken.status).toBe(200);
    expect(taken.body.dose.status).toBe('TAKEN');

    if (medData.body.doses[1]) {
      const skipped = await request(app)
        .post(`/api/medications/doses/${medData.body.doses[1].id}/action`)
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ action: 'SKIPPED' });
      expect(skipped.status).toBe(200);
      expect(skipped.body.dose.status).toBe('SKIPPED');
    }

    // Create an overdue dose (>3h ago) and verify scheduler marks it MISSED
    const oldDose = await prisma.medicationDose.create({
      data: {
        scheduleId: schedRes.body.schedule.id,
        patientId,
        scheduledFor: new Date(Date.now() - 4 * 60 * 60 * 1000),
        status: 'PENDING'
      }
    });
    await processDueJobs();
    const refreshedOld = await prisma.medicationDose.findUnique({ where: { id: oldDose.id } });
    expect(refreshedOld?.status).toBe('MISSED');
  });

  it('enforces granular caretaker permissions, multi-party coordination, and immediate revocation', async () => {
    const inv = await request(app)
      .post('/api/caretakers/invite')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ caretakerEmail: 'caretaker@test.local', relationship: 'Sister' });
    expect(inv.status).toBe(201);
    caretakerRelId = inv.body.relationship.id;

    const accept = await request(app)
      .patch(`/api/caretakers/${caretakerRelId}/respond`)
      .set('Authorization', `Bearer ${caretakerToken}`)
      .send({ action: 'ACCEPT' });
    expect(accept.status).toBe(200);
    expect(accept.body.relationship.status).toBe('ACTIVE');

    // Initially manageAppointments=false and assistDonorRequests=false -> blocked
    const blockedBook = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${caretakerToken}`)
      .send({ slotId: slotId2, patientId });
    expect(blockedBook.status).toBe(403);

    // Patient grants manageAppointments, assistDonorRequests, viewDoctorCommunication, viewMedicalRecords
    const permUpdate = await request(app)
      .put(`/api/caretakers/${caretakerRelId}/permissions`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        viewAppointments: true,
        manageAppointments: true,
        viewMedications: true,
        recordMedicationTaken: true,
        viewMedicalRecords: true,
        viewPrescriptions: true,
        assistDonorRequests: true,
        viewDoctorCommunication: true,
        receiveEmergencyAlerts: true
      });
    expect(permUpdate.status).toBe(200);

    const caretakerAppointmentDetails = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${caretakerToken}`);
    expect(caretakerAppointmentDetails.status).toBe(200);
    expect(caretakerAppointmentDetails.body.appointment.patient.patientProfile).toBeNull();

      const caretakerRxAllowed = await request(app)
        .get(`/api/prescriptions?patientId=${patientId}`)
        .set('Authorization', `Bearer ${caretakerToken}`);
      expect(caretakerRxAllowed.body.prescriptions.map((item: { id: string }) => item.id)).toContain(
        prescriptionIdV1
      );

      await request(app)
        .put(`/api/caretakers/${caretakerRelId}/permissions`)
        .set('Authorization', `Bearer ${patientToken}`)
        .send({
          viewAppointments: true,
          manageAppointments: true,
          viewMedications: true,
          recordMedicationTaken: true,
          viewMedicalRecords: true,
          viewPrescriptions: false,
          assistDonorRequests: true,
          viewDoctorCommunication: true,
          receiveEmergencyAlerts: true
        });
      const caretakerRxRevoked = await request(app)
        .get(`/api/prescriptions?patientId=${patientId}`)
        .set('Authorization', `Bearer ${caretakerToken}`);
      expect(caretakerRxRevoked.body.prescriptions).toHaveLength(0);

      await request(app)
        .put(`/api/caretakers/${caretakerRelId}/permissions`)
        .set('Authorization', `Bearer ${patientToken}`)
        .send({
          viewAppointments: true,
          manageAppointments: true,
          viewMedications: true,
          recordMedicationTaken: true,
          viewMedicalRecords: true,
          viewPrescriptions: true,
          assistDonorRequests: true,
          viewDoctorCommunication: true,
          receiveEmergencyAlerts: true
        });
      const caretakerRxRestored = await request(app)
        .get(`/api/prescriptions?patientId=${patientId}`)
        .set('Authorization', `Bearer ${caretakerToken}`);
      expect(caretakerRxRestored.body.prescriptions.map((item: { id: string }) => item.id)).toContain(
        prescriptionIdV1
      );

    // Now caretaker CAN book appointment & assist with donor request & view medical record
    const allowedBook = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${caretakerToken}`)
      .send({ slotId: slotId2, patientId, reason: 'Booked by caretaker' });
    expect(allowedBook.status).toBe(201);

    const caretakerDonorRequest = await request(app)
      .post('/api/donors/requests')
      .set('Authorization', `Bearer ${caretakerToken}`)
      .send({
        patientId,
        requestedBloodGroup: 'A_POS',
        unitsNeeded: 1,
        hospitalName: 'South City Hospital',
        urgency: 'URGENT'
      });
    expect(caretakerDonorRequest.status).toBe(201);
    const caretakerDonorRequestId = caretakerDonorRequest.body.donorRequest.id;

    const caretakerRequestBeforeResponse = await request(app)
      .get('/api/donors/requests')
      .set('Authorization', `Bearer ${caretakerToken}`);
    const patientRequestBeforeResponse = await request(app)
      .get('/api/donors/requests')
      .set('Authorization', `Bearer ${patientToken}`);
    const doctorRequestBeforeResponse = await request(app)
      .get('/api/donors/requests')
      .set('Authorization', `Bearer ${doctorToken}`);
    const caretakerRequestEntry = caretakerRequestBeforeResponse.body.requests.find(
      (item: { id: string }) => item.id === caretakerDonorRequestId
    );
    expect(caretakerRequestEntry).toBeTruthy();
    expect(
      caretakerRequestEntry.responses.every(
        (response: { donor: { phone: string | null } }) => response.donor.phone === null
      )
    ).toBe(true);
    expect(
      patientRequestBeforeResponse.body.requests.some(
        (item: { id: string }) => item.id === caretakerDonorRequestId
      )
    ).toBe(true);
    expect(
      doctorRequestBeforeResponse.body.requests.some(
        (item: { id: string }) => item.id === caretakerDonorRequestId
      )
    ).toBe(true);

    const notifiedDoctor = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(
      notifiedDoctor.body.notifications.some(
        (notification: { entityId?: string }) => notification.entityId === caretakerDonorRequestId
      )
    ).toBe(true);

    const caretakerDonorAccepted = await request(app)
      .post(`/api/donors/requests/${caretakerDonorRequestId}/respond`)
      .set('Authorization', `Bearer ${donorToken}`)
      .send({ status: 'ACCEPTED', consentToShareContact: true });
    expect(caretakerDonorAccepted.status).toBe(200);

    const caretakerRequestAfterResponse = await request(app)
      .get('/api/donors/requests')
      .set('Authorization', `Bearer ${caretakerToken}`);
    const caretakerRequestAfterEntry = caretakerRequestAfterResponse.body.requests.find(
      (item: { id: string }) => item.id === caretakerDonorRequestId
    );
    expect(
      caretakerRequestAfterEntry.responses.some(
        (response: { donor: { id: string; phone: string | null } }) =>
          response.donor.id === donorId && response.donor.phone === '9822223333'
      )
    ).toBe(true);

    const caretakerDonorChat = await request(app)
      .post('/api/messaging/conversations')
      .set('Authorization', `Bearer ${caretakerToken}`)
      .send({ participantIds: [donorId], donorRequestId: caretakerDonorRequestId });
    expect(caretakerDonorChat.status).toBe(201);

    const unauthorizedDonorChat = await request(app)
      .post('/api/messaging/conversations')
      .set('Authorization', `Bearer ${patient2Token}`)
      .send({ participantIds: [donorId], donorRequestId: caretakerDonorRequestId });
    expect(unauthorizedDonorChat.status).toBe(403);

    const linkedDoctorContactsDonor = await request(app)
      .patch(`/api/donors/requests/${caretakerDonorRequestId}/status`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ status: 'CONTACTED', donorId });
    expect(linkedDoctorContactsDonor.status).toBe(200);
    const caretakerRequestUpdates = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${caretakerToken}`);
    const donorRequestUpdates = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${donorToken}`);
    expect(
      caretakerRequestUpdates.body.notifications.some(
        (notification: { entityId?: string; type?: string }) =>
          notification.entityId === caretakerDonorRequestId &&
          notification.type === 'DONOR_REQUEST_CONTACTED'
      )
    ).toBe(true);
    expect(
      donorRequestUpdates.body.notifications.some(
        (notification: { entityId?: string; type?: string }) =>
          notification.entityId === caretakerDonorRequestId &&
          notification.type === 'DONOR_REQUEST_CONTACTED'
      )
    ).toBe(true);

    const ctRecordGrant = await request(app)
      .patch(`/api/records/${recordId}/access`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        targetUserId: caretakerId,
        canView: true,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      });
    expect(ctRecordGrant.status).toBe(200);

    const ctViewRecord = await request(app)
      .get(`/api/records/${recordId}/file`)
      .set('Authorization', `Bearer ${caretakerToken}`);
    expect(ctViewRecord.status).toBe(200);

    // 3-way Patient + Doctor + Caretaker conversation works!
    const careTeamChat = await request(app)
      .post('/api/messaging/conversations')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        participantIds: [doctorId, caretakerId],
        patientId,
        title: 'Patient-Doctor-Caretaker Care Team'
      });
    expect(careTeamChat.status).toBe(201);
    const convId = careTeamChat.body.conversation.id;

    const sendMsg = await request(app)
      .post(`/api/messaging/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${caretakerToken}`)
      .send({ content: 'Follow-up scheduled for next week.' });
    expect(sendMsg.status).toBe(201);

    // Unauthorised outsider (patient2) cannot read this conversation
    const outsiderRead = await request(app)
      .get(`/api/messaging/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${patient2Token}`);
    expect(outsiderRead.status).toBe(403);

    // Emergency SOS notifies caretaker
    const sosRes = await request(app)
      .post('/api/emergency/sos')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ message: 'Feeling dizzy' });
    expect(sosRes.status).toBe(200);
    expect(sosRes.body.notifiedCaretakersCount).toBe(1);
    expect(sosRes.body.externalEmergencyCallPlaced).toBe(false);

    // Immediate revocation blocks caretaker!
    const revoke = await request(app)
      .patch(`/api/caretakers/${caretakerRelId}/respond`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ action: 'REVOKE' });
    expect(revoke.status).toBe(200);

    const blockedAfterRevoke = await request(app)
      .get(`/api/records/${recordId}/file`)
      .set('Authorization', `Bearer ${caretakerToken}`);
    expect(blockedAfterRevoke.status).toBe(403);
  });

  it('executes urgent doctor-donor matching, donor consent privacy, and doctor-donor communication', async () => {
    // Doctor initiates urgent A_POS blood request -> O_NEG (donor) and O_POS (donorPrivate) are both compatible!
    const createReq = await request(app)
      .post('/api/donors/requests')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        requestedBloodGroup: 'A_POS',
        unitsNeeded: 2,
        hospitalName: 'City Heart Institute',
        city: 'Bengaluru',
        urgency: 'CRITICAL',
        clinicalNotes: 'Urgent surgical prep'
      });
    expect(createReq.status).toBe(201);
    expect(createReq.body.matchedDonorsCount).toBe(2);
    donorRequestId = createReq.body.donorRequest.id;

    // Donor sees notification
    const donNotifs = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${donorToken}`);
    expect(
      donNotifs.body.notifications.some(
        (n: { entityId?: string }) => n.entityId === donorRequestId
      )
    ).toBe(true);

    // Before donor accepts/consents, doctor CANNOT see donor phone or start donor chat
    const beforeAccept = await request(app)
      .get('/api/donors/requests')
      .set('Authorization', `Bearer ${doctorToken}`);
    const reqDataBefore = beforeAccept.body.requests.find((r: { id: string }) => r.id === donorRequestId);
    expect(reqDataBefore.responses.every((r: { donor: { phone: string | null } }) => r.donor.phone === null)).toBe(true);

    const unconsentedChat = await request(app)
      .post('/api/messaging/conversations')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ participantIds: [donorPrivateId], donorRequestId });
    expect(unconsentedChat.status).toBe(403);

    const prematureFulfillment = await request(app)
      .patch(`/api/donors/requests/${donorRequestId}/status`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ status: 'FULFILLED', donorId: donorPrivateId });
    expect(prematureFulfillment.status).toBe(409);

    // Donor accepts WITH contact consent
    const respAccept = await request(app)
      .post(`/api/donors/requests/${donorRequestId}/respond`)
      .set('Authorization', `Bearer ${donorToken}`)
      .send({
        status: 'ACCEPTED',
        consentToShareContact: true,
        message: 'On my way to City Heart Institute'
      });
    expect(respAccept.status).toBe(200);

    // Private donor declines without contact consent
    const respDecline = await request(app)
      .post(`/api/donors/requests/${donorRequestId}/respond`)
      .set('Authorization', `Bearer ${donorPrivateToken}`)
      .send({ status: 'DECLINED', consentToShareContact: false });
    expect(respDecline.status).toBe(200);

    // Doctor can now see consenting donor's phone (since allowPhoneSharing=true AND consentToShareContact=true)
    const afterAccept = await request(app)
      .get('/api/donors/requests')
      .set('Authorization', `Bearer ${doctorToken}`);
    const reqDataAfter = afterAccept.body.requests.find((r: { id: string }) => r.id === donorRequestId);
    const consentingResp = reqDataAfter.responses.find(
      (r: { donor: { id: string } }) => r.donor.id === donorId
    );
    const decliningResp = reqDataAfter.responses.find(
      (r: { status: string }) => r.status === 'DECLINED'
    );
    expect(consentingResp.donor.phone).toBe('9822223333');
    expect(decliningResp.donor.id).toBe('');
    expect(decliningResp.donor.phone).toBeNull();

    // Doctor can now start consent-verified conversation with donor
    const consentedChat = await request(app)
      .post('/api/messaging/conversations')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ participantIds: [donorId], donorRequestId });
    expect(consentedChat.status).toBe(201);

    // Doctor marks fulfilled -> DonationHistory entry persisted
    const fulfill = await request(app)
      .patch(`/api/donors/requests/${donorRequestId}/status`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ status: 'FULFILLED', donorId, unitsDonated: 2 });
    expect(fulfill.status).toBe(200);
    const duplicateFulfill = await request(app)
      .patch(`/api/donors/requests/${donorRequestId}/status`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ status: 'FULFILLED', donorId, unitsDonated: 2 });
    expect(duplicateFulfill.status).toBe(400);

    const histRes = await request(app)
      .get('/api/donors/history')
      .set('Authorization', `Bearer ${donorToken}`);
    expect(histRes.body.history).toHaveLength(1);

    // Patient-initiated donor request workflow also works
    const patDonorReq = await request(app)
      .post('/api/donors/requests')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requestedBloodGroup: 'O_POS',
        unitsNeeded: 1,
        hospitalName: 'St. Martha Hospital',
        urgency: 'NORMAL'
      });
    expect(patDonorReq.status).toBe(201);
    privateDonorRequestId = patDonorReq.body.donorRequest.id;
    expect(privateDonorRequestId).toBeTruthy();

    const linkedDoctorRequests = await request(app)
      .get('/api/donors/requests')
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(
      linkedDoctorRequests.body.requests.some(
        (item: { id: string }) => item.id === privateDonorRequestId
      )
    ).toBe(true);

    await prisma.donorRequest.update({
      where: { id: privateDonorRequestId },
      data: { expiresAt: new Date(Date.now() - 60_000) }
    });
    const expiration = await processDueJobs();
    expect(expiration.expiredDonorRequests).toBe(1);
    const expiredRequest = await prisma.donorRequest.findUnique({
      where: { id: privateDonorRequestId },
      select: { status: true }
    });
    expect(expiredRequest?.status).toBe('EXPIRED');

    const donorExpiryNotifications = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${donorPrivateToken}`);
    expect(
      donorExpiryNotifications.body.notifications.some(
        (notification: { entityId?: string; type?: string }) =>
          notification.entityId === privateDonorRequestId &&
          notification.type === 'DONOR_REQUEST_EXPIRED'
      )
    ).toBe(true);
  });

  it('enforces organ pledge visibility and secure contact consent', async () => {
    await prisma.doctorProfile.update({
      where: { userId: doctorId },
      data: { isVerified: true }
    });
    const donorConsent = await request(app)
      .put('/api/donors/organ-pledge')
      .set('Authorization', `Bearer ${donorToken}`)
      .send({
        categories: ['Kidneys'],
        consentVisibility: true,
        consentContact: true,
        preferredContact: 'PHONE',
        allowPhoneSharing: true
      });
    expect(donorConsent.status).toBe(200);

    const patientPledges = await request(app)
      .get('/api/donors/organ-pledges')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(patientPledges.body.pledges).toContainEqual({ category: 'Kidneys', count: 1 });
    expect(JSON.stringify(patientPledges.body)).not.toContain(donorId);

    const doctorPledges = await request(app)
      .get('/api/donors/organ-pledges')
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(doctorPledges.status).toBe(200);
    expect(doctorPledges.body.pledges[0].categories).toContain('Kidneys');
    expect(JSON.stringify(doctorPledges.body)).not.toContain('Vikram Rao');
    const donorRef = doctorPledges.body.pledges[0].donorRef;

    const accessRequest = await request(app)
      .post('/api/donors/organ-requests')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ donorId: donorRef, reason: 'Requesting a conversation about your listed interest.' });
    expect(accessRequest.status).toBe(201);
    const requestId = accessRequest.body.request.id;

    const privateRequestList = await request(app)
      .get('/api/donors/organ-requests')
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(privateRequestList.body.requests[0].donor.id).toBe('');
    expect(privateRequestList.body.requests[0].donor.phone).toBeNull();

    const donorRespond = await request(app)
      .patch(`/api/donors/organ-requests/${requestId}/respond`)
      .set('Authorization', `Bearer ${donorToken}`)
      .send({ action: 'ACCEPT' });
    expect(donorRespond.status).toBe(200);

    const acceptedList = await request(app)
      .get('/api/donors/organ-requests')
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(acceptedList.body.requests[0].donor.id).toBe(donorId);
    expect(acceptedList.body.requests[0].donor.phone).toBe('9822223333');

    const donorConversation = await request(app)
      .post('/api/messaging/conversations')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ participantIds: [donorId], donorContactRequestId: requestId });
    expect(donorConversation.status).toBe(201);
    const donorConversationId = donorConversation.body.conversation.id;
    const message = await request(app)
      .post(`/api/messaging/conversations/${donorConversationId}/messages`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ content: 'Thank you for accepting my contact request.' });
    expect(message.status).toBe(201);

    await request(app)
      .put('/api/donors/organ-pledge')
      .set('Authorization', `Bearer ${donorToken}`)
      .send({
        categories: ['Kidneys'],
        consentVisibility: true,
        consentContact: false,
        preferredContact: 'PHONE',
        allowPhoneSharing: true
      });
    const afterRevoke = await request(app)
      .get(`/api/messaging/conversations/${donorConversationId}/messages`)
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(afterRevoke.status).toBe(403);

    const withdrawn = await request(app)
      .delete('/api/donors/organ-pledge')
      .set('Authorization', `Bearer ${donorToken}`);
    expect(withdrawn.status).toBe(200);
    const pledgeState = await request(app)
      .get('/api/donors/organ-pledge')
      .set('Authorization', `Bearer ${donorToken}`);
    expect(pledgeState.body.pledge.status).toBe('WITHDRAWN');
    expect(pledgeState.body.pledge.events.map((event: { action: string }) => event.action)).toContain(
      'WITHDRAWN'
    );
  });

  it('persists manual location updates and returns real analytics from DB', async () => {
    const locUpdate = await request(app)
      .put('/api/locations/me')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        address: '100 Feet Road, Indiranagar',
        city: 'Bengaluru',
        latitude: 12.9784,
        longitude: 77.6408,
        source: 'MANUAL'
      });
    expect(locUpdate.status).toBe(200);
    expect(locUpdate.body.location.city).toBe('Bengaluru');

    const organNeed = await request(app)
      .post('/api/donors/requests')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requestedBloodGroup: 'O_POS',
        unitsNeeded: 1,
        hospitalName: 'City Heart Institute',
        urgency: 'URGENT',
        isOrganInterestInquiry: true,
        requestedDonationCategory: 'Kidney',
        requestInformation: 'General awareness request for transplant evaluation.',
        doctorContact: 'Dr. Test, City Heart Institute'
      });
    expect(organNeed.status).toBe(201);
    expect(organNeed.body.donorRequest.isOrganInterestInquiry).toBe(true);
    expect(organNeed.body.donorRequest.requestedDonationCategory).toBe('Kidney');

    const patAnalytics = await request(app)
      .get('/api/analytics/dashboard')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(patAnalytics.status).toBe(200);
    expect(patAnalytics.body.totals.medicalRecords).toBe(1);
    expect(patAnalytics.body.totals.activePrescriptions).toBe(1);
  });
});
