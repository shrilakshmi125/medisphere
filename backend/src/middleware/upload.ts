import multer from 'multer';
import { env } from '../config/env.js';
import { AppError } from './errorHandler.js';

const ALLOWED_MEDICAL_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png'
]);

export const medicalUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.maxFileSizeMb * 1024 * 1024
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MEDICAL_MIMES.has(file.mimetype.toLowerCase())) {
      cb(new AppError('Only PDF, JPG, JPEG, and PNG files are allowed', 400));
      return;
    }
    cb(null, true);
  }
});

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024
  },
  fileFilter: (_req, file, cb) => {
    const allowed = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
    if (!allowed.has(file.mimetype.toLowerCase())) {
      cb(new AppError('Only JPG, JPEG, PNG, and WebP images are allowed', 400));
      return;
    }
    cb(null, true);
  }
});
