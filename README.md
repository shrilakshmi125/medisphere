# MediSphere — Interconnected Full-Stack Healthcare Ecosystem

MediSphere is a full-stack healthcare coordination web application built with **React, Vite, TypeScript, Tailwind CSS, Framer Motion, Recharts, Leaflet, Node.js, Express, Socket.IO, PostgreSQL, and Prisma ORM**.

It connects **four primary account roles**—**Patient**, **Doctor**, **Blood & Organ Donor**, and **Caretaker**—inside one shared, permission-controlled database and real-time messaging/notification system with **zero fake or seeded production data**.

---

## Architecture & Directory Structure

```text
medisphere/
├── backend/
│   ├── prisma/
│   │   └── schema.prisma         # Full PostgreSQL relational schema
│   ├── src/
│   │   ├── config/               # env, prisma, socket.io
│   │   ├── controllers/          # auth, profile, doctor, appointment, records, prescriptions, medications, donor, caretaker, messaging, notifications, location, emergency, analytics
│   │   ├── middleware/           # JWT auth, RBAC, multer upload validation, rate limiting, Zod validation, error handling
│   │   ├── routes/               # Express REST API routes
│   │   ├── services/             # notifications, SMTP email, Cloudinary/local storage, caretaker access, donor matching, OSM geocoding/Overpass, node-cron dose scheduler
│   │   ├── utils/                # RBC blood compatibility, bcrypt/JWT crypto, Haversine geo, audit logger
│   │   ├── validation/           # Zod schemas
│   │   ├── tests/                # Vitest + Supertest + real PostgreSQL integration tests
│   │   ├── app.ts
│   │   └── server.ts
├── frontend/
│   ├── src/
│   │   ├── api/client.ts         # Axios client with JWT refresh-token rotation
│   │   ├── components/           # Layout, shared UI, MessagingPanel, FacilityDiscoveryPanel (Leaflet), MedicalRecordsPanel (in-app viewer), MedicationPanel, ProfileSettingsPanel
│   │   ├── context/              # AuthContext, SocketContext, ToastContext
│   │   ├── pages/                # LandingPage, LoginPage, RegisterPage (4 roles), PatientDashboard, DoctorDashboard, DonorDashboard, CaretakerDashboard
│   │   └── types/
│   └── vercel.json               # SPA routing for Vercel
├── scripts/
│   └── dev-db.mjs                # Local embedded PostgreSQL runner for development when system Postgres is absent
├── .env.example
└── render.yaml                   # Render blueprint (API + PostgreSQL)
```

---

## Role-to-Role Connection Matrix

| # | Connection | Backend Enforcement & Implemented Workflows |
|---|------------|-------------------------------------------------|
| 1 | **Patient ↔ Doctor** | Doctors publish non-overlapping `AppointmentSlot`s; Patients book via serializable transaction (`activeSlotId` unique constraint prevents double booking); `PatientDoctorRelationship` links accounts; Doctors issue versioned `Prescription`s; Patients grant/revoke `MedicalRecordAccess`; direct `Conversation`s. |
| 2 | **Doctor ↔ Donor** | Doctors initiate urgent `DonorRequest`s; `donorMatchingService` matches RBC-compatible, available donors; `Notification` alerts sent; Donors accept/decline/defer and toggle `consentToShareContact`; Doctor can only see phone/message donors who consented. |
| 3 | **Patient ↔ Donor** | Patients search compatible donors (contact details masked until consent), submit blood requests, receive response notifications, and chat with consenting donors. |
| 4 | **Patient ↔ Caretaker** | Patients invite/accept Caretakers (`CaretakerPatientRelationship`) and control 9 granular `CaretakerPermission` flags with immediate revocation and audit logging. |
| 5 | **Doctor ↔ Caretaker** | Caretakers with `manageAppointments` book/manage appointments with Doctors; Caretakers with `viewDoctorCommunication` join Doctor conversations and receive clinical updates. |
| 6 | **Caretaker ↔ Donor** | Caretakers with `assistDonorRequests` submit blood requests on behalf of linked Patients and track donor responses. |
| 7 | **Patient ↔ Doctor ↔ Caretaker** | Three-way `CARE_TEAM` conversations, shared appointment updates, prescription notifications, and authorised record access. |
| 8 | **Patient ↔ Doctor ↔ Donor** | Doctor initiates urgent blood request linked to a Patient; Patient and Doctor receive donor acceptance notifications and coordinate hospital fulfillment. |
| 9 | **Patient ↔ Caretaker ↔ Donor** | Caretaker initiates or monitors Patient's donor request with `assistDonorRequests` permission; both Patient and Caretaker receive donor updates. |
| 10 | **Doctor ↔ Caretaker ↔ Donor** | Doctor's urgent request linked to Patient also notifies Patient's authorised Caretakers to help coordinate hospital logistics. |
| 11 | **Patient ↔ Doctor ↔ Caretaker ↔ Donor** | Multi-party `DONOR_COORDINATION` conversations, shared `DonorRequest` lifecycle (`PENDING → NOTIFYING → RESPONDED → ACCEPTED → CONTACTED → FULFILLED`), and persistent `Notification` history. |

---

## Local Development Setup

### 1. Prerequisites
- **Node.js** 20+ (tested on Node v26)
- **PostgreSQL** 15+ (or use the bundled local development runner `npm run dev:db`)

### 2. Environment Variables
Copy `.env.example` to `backend/.env` (and configure `frontend/.env` if overriding `VITE_API_URL`):
- Set `DATABASE_URL` to your PostgreSQL connection string.
- Set strong random secrets for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.
- For local college demonstrations only, set `DEMO_DOCTOR_PLEDGE_ACCESS=true` in `backend/.env` to allow authenticated Doctor-role accounts to view consented organ pledges. It is disabled by default and never bypasses production verification.

### 3. Install & Prepare Database
```bash
npm install

# Optional: if you don't have PostgreSQL installed locally, start the bundled dev Postgres in terminal 1:
npm run dev:db

# Generate Prisma Client and apply the existing migrations (from the repository root):
npm run prisma:generate
npm exec --workspace=backend -- prisma migrate deploy
```

### 4. Run Application
```bash
# From repository root (starts PostgreSQL if needed, Express API on :5000, and Vite on :5173)
npm run dev
```

### 5. Run Automated Tests & Production Builds
```bash
npm test
npm run build
```

---

## External Services & Credentials Required for Production

| Service | Purpose | Required Env Variables | Free / Low-Cost Option |
|---------|---------|------------------------|------------------------|
| **Hosted PostgreSQL** | Persistent relational database | `DATABASE_URL` | Neon, Supabase, or Render PostgreSQL (free tiers available) |
| **Cloudinary** | Persistent cloud file storage for medical PDFs/images (recommended over local disk on stateless hosts) | `STORAGE_PROVIDER=cloudinary`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Cloudinary Free tier (or mount a persistent disk volume with `STORAGE_PROVIDER=local`) |
| **SMTP Email Provider** | Email verification & password reset emails | `EMAIL_PROVIDER=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Resend SMTP, Brevo, or Gmail App Password (`disabled` by default when unconfigured) |
| **OpenStreetMap (Nominatim & Overpass)** | Geocoding & genuine nearby hospital/pharmacy discovery | `GEOCODING_USER_AGENT` (no API key needed) | Free public endpoints (rate-limited; set a descriptive User-Agent) |

---

## Production Deployment Guide

### Backend (Render)
1. Push repository to GitHub (ensure `.env` and `uploads/` are gitignored).
2. Create a new **Blueprint** or Web Service on Render using `render.yaml`:
   - Root Directory: `backend`
   - Build Command: `npm install && npx prisma generate && npm run build`
   - Start Command: `npx prisma migrate deploy && npm run start`
   - Health Check Path: `/api/health`
3. Set `FRONTEND_URL` and `CORS_ORIGINS` to your deployed Vercel frontend URL (`https://your-app.vercel.app`), plus Cloudinary & SMTP credentials.

### Frontend (Vercel)
1. Import repository in Vercel with Root Directory set to `frontend`.
2. Framework Preset: **Vite** (`npm run build`, output `dist`).
3. Add Environment Variables:
   - `VITE_API_URL=https://your-backend.onrender.com/api`
   - `VITE_SOCKET_URL=https://your-backend.onrender.com`
4. `frontend/vercel.json` handles client-side React Router rewrites automatically.

### Backup & Security Checklist
- Enable automated daily PostgreSQL snapshots on your database host.
- Rotate `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` securely.
- Enforce HTTPS-only origins in `CORS_ORIGINS`.
- Never commit `.env` files.
