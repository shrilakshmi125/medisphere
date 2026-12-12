import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { errorHandler } from './middleware/errorHandler.js';
import authRoutes from './routes/authRoutes.js';
import doctorRoutes from './routes/doctorRoutes.js';
import appointmentRoutes from './routes/appointmentRoutes.js';
import {
  medicalRecordRouter,
  medicationRouter,
  prescriptionRouter
} from './routes/clinicalRoutes.js';
import {
  analyticsRouter,
  caretakerRouter,
  donorRouter,
  emergencyRouter,
  locationRouter,
  messagingRouter,
  notificationRouter
} from './routes/ecosystemRoutes.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' }
    })
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (env.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        if (
          !env.isProd &&
          /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
        ) {
          callback(null, true);
          return;
        }
        callback(new Error(`CORS origin not allowed: ${origin}`));
      },
      credentials: true
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  app.use('/api', apiLimiter);

  app.get('/api/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({
        status: 'ok',
        service: 'medisphere-api',
        database: 'connected',
        timestamp: new Date().toISOString()
      });
    } catch {
      res.status(503).json({
        status: 'degraded',
        service: 'medisphere-api',
        database: 'disconnected',
        timestamp: new Date().toISOString()
      });
    }
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/doctors', doctorRoutes);
  app.use('/api/appointments', appointmentRoutes);
  app.use('/api/records', medicalRecordRouter);
  app.use('/api/prescriptions', prescriptionRouter);
  app.use('/api/medications', medicationRouter);
  app.use('/api/donors', donorRouter);
  app.use('/api/caretakers', caretakerRouter);
  app.use('/api/messaging', messagingRouter);
  app.use('/api/notifications', notificationRouter);
  app.use('/api/locations', locationRouter);
  app.use('/api/emergency', emergencyRouter);
  app.use('/api/analytics', analyticsRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  app.use(errorHandler);
  return app;
}
