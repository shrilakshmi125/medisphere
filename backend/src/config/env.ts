import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
  demoDoctorPledgeAccess:
    process.env.DEMO_DOCTOR_PLEDGE_ACCESS === 'true' && process.env.NODE_ENV !== 'production',
  port: Number(process.env.PORT ?? 5000),
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:5173',
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@localhost:5433/medisphere?schema=public',
  jwtAccessSecret:
    process.env.JWT_ACCESS_SECRET ??
    'dev-only-medisphere-access-secret-change-in-production-32chars',
  jwtRefreshSecret:
    process.env.JWT_REFRESH_SECRET ??
    'dev-only-medisphere-refresh-secret-change-in-production-32chars',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS ?? (process.env.NODE_ENV === 'test' ? 6 : 12)),
  storageProvider: (process.env.STORAGE_PROVIDER ?? 'local').toLowerCase() as 'local' | 'cloudinary',
  uploadDir: path.resolve(
    path.resolve(__dirname, '../..'),
    process.env.UPLOAD_DIR ?? './uploads'
  ),
  maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB ?? 10),
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME ?? '',
    apiKey: process.env.CLOUDINARY_API_KEY ?? '',
    apiSecret: process.env.CLOUDINARY_API_SECRET ?? ''
  },
  email: {
    provider: (process.env.EMAIL_PROVIDER ?? 'disabled').toLowerCase() as 'smtp' | 'disabled',
    host: process.env.SMTP_HOST ?? '',
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
    from: process.env.EMAIL_FROM ?? 'MediSphere <no-reply@medisphere.local>'
  },
  geocodingUserAgent: process.env.GEOCODING_USER_AGENT ?? 'MediSphere-Healthcare-App/1.0',
  overpassApiUrl: process.env.OVERPASS_API_URL ?? 'https://overpass-api.de/api/interpreter',
  nominatimApiUrl: process.env.NOMINATIM_API_URL ?? 'https://nominatim.openstreetmap.org',
  defaultEmergencyNumber: process.env.DEFAULT_EMERGENCY_NUMBER ?? '112'
};
