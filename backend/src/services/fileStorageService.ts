import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { StorageProvider } from '@prisma/client';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';

function isCloudinaryConfigured(): boolean {
  return Boolean(
    env.storageProvider === 'cloudinary' &&
      env.cloudinary.cloudName &&
      env.cloudinary.apiKey &&
      env.cloudinary.apiSecret
  );
}

if (isCloudinaryConfigured()) {
  cloudinary.config({
    cloud_name: env.cloudinary.cloudName,
    api_key: env.cloudinary.apiKey,
    api_secret: env.cloudinary.apiSecret
  });
}

export interface StoredFileResult {
  storageProvider: StorageProvider;
  storageKey: string;
  fileUrl: string | null;
}

export async function saveUploadedFile(params: {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
  folder: string;
}): Promise<StoredFileResult> {
  const safeExt = path.extname(params.originalName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
  const uniqueName = `${Date.now()}-${crypto.randomBytes(12).toString('hex')}${safeExt}`;

  if (isCloudinaryConfigured()) {
    const resourceType = params.mimeType === 'application/pdf' ? 'raw' : 'image';
    const result = await new Promise<{ public_id: string; secure_url: string }>((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: `medisphere/${params.folder}`,
          public_id: uniqueName,
          resource_type: resourceType,
          type: 'authenticated'
        },
        (error, uploaded) => {
          if (error || !uploaded) {
            reject(error ?? new Error('Cloudinary upload failed'));
            return;
          }
          resolve({ public_id: uploaded.public_id, secure_url: uploaded.secure_url });
        }
      );
      uploadStream.end(params.buffer);
    });

    return {
      storageProvider: StorageProvider.CLOUDINARY,
      storageKey: result.public_id,
      fileUrl: result.secure_url
    };
  }

  const targetDir = path.join(env.uploadDir, params.folder);
  await fs.mkdir(targetDir, { recursive: true });
  const relativeKey = path.join(params.folder, uniqueName);
  const fullPath = path.join(env.uploadDir, relativeKey);
  await fs.writeFile(fullPath, params.buffer);

  return {
    storageProvider: StorageProvider.LOCAL,
    storageKey: relativeKey.replace(/\\/g, '/'),
    fileUrl: null
  };
}

export async function readStoredFileBuffer(params: {
  storageProvider: StorageProvider;
  storageKey: string;
  mimeType: string;
}): Promise<Buffer> {
  if (params.storageProvider === StorageProvider.LOCAL) {
    const normalized = path.normalize(params.storageKey).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.resolve(env.uploadDir, normalized);
    if (!fullPath.startsWith(path.resolve(env.uploadDir))) {
      throw new AppError('Invalid file path', 400);
    }
    try {
      return await fs.readFile(fullPath);
    } catch {
      throw new AppError('Stored document file not found on storage volume', 404);
    }
  }

  const resourceType = params.mimeType === 'application/pdf' ? 'raw' : 'image';
  const signedUrl = cloudinary.url(params.storageKey, {
    resource_type: resourceType,
    type: 'authenticated',
    sign_url: true,
    secure: true
  });
  const response = await fetch(signedUrl);
  if (!response.ok) {
    throw new AppError('Unable to retrieve document from cloud storage', 502);
  }
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

export async function deleteStoredFile(params: {
  storageProvider: StorageProvider;
  storageKey: string;
  mimeType: string;
}): Promise<void> {
  if (params.storageProvider === StorageProvider.LOCAL) {
    const fullPath = path.resolve(env.uploadDir, params.storageKey);
    if (fullPath.startsWith(path.resolve(env.uploadDir))) {
      await fs.unlink(fullPath).catch(() => undefined);
    }
    return;
  }

  const resourceType = params.mimeType === 'application/pdf' ? 'raw' : 'image';
  await cloudinary.uploader
    .destroy(params.storageKey, { resource_type: resourceType, type: 'authenticated' })
    .catch(() => undefined);
}
