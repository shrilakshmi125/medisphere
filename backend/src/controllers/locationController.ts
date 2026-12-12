import { Request, Response } from 'express';
import { LocationSource, UserRole } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { discoverNearbyFacilities, geocodeAddress } from '../services/locationService.js';

export async function geocode(req: Request, res: Response): Promise<void> {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) {
    throw new AppError('Search query (q) must be at least 2 characters', 400);
  }
  const results = await geocodeAddress(q);
  res.json({ results });
}

export async function getNearbyFacilities(req: Request, res: Response): Promise<void> {
  const lat = Number(req.query.latitude);
  const lon = Number(req.query.longitude);
  const radius = req.query.radiusMeters ? Number(req.query.radiusMeters) : 5000;
  const type = (req.query.type as 'hospital' | 'pharmacy' | 'all' | undefined) ?? 'all';

  if (Number.isNaN(lat) || Number.isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new AppError('Valid latitude and longitude coordinates are required', 400);
  }

  const facilities = await discoverNearbyFacilities({
    latitude: lat,
    longitude: lon,
    radiusMeters: radius,
    facilityType: type
  });

  res.json({ facilities });
}

export async function updateMyLocation(req: Request, res: Response): Promise<void> {
  const user = req.user!;
  const { address, city, state, country, postalCode, latitude, longitude, source } = req.body;

  if (!address || String(address).trim().length < 2) {
    throw new AppError('Address is required', 400);
  }

  const created = await prisma.$transaction(async (tx) => {
    const location = await tx.location.create({
      data: {
        address: String(address).trim(),
        city: city ?? null,
        state: state ?? null,
        country: country ?? null,
        postalCode: postalCode ?? null,
        latitude: latitude != null ? Number(latitude) : null,
        longitude: longitude != null ? Number(longitude) : null,
        source: source ?? LocationSource.MANUAL
      }
    });

    if (user.role === UserRole.PATIENT) {
      await tx.patientProfile.update({
        where: { userId: user.id },
        data: { locationId: location.id }
      });
    } else if (user.role === UserRole.DOCTOR) {
      await tx.doctorProfile.update({
        where: { userId: user.id },
        data: { locationId: location.id }
      });
    } else if (user.role === UserRole.DONOR) {
      await tx.donorProfile.update({
        where: { userId: user.id },
        data: { locationId: location.id }
      });
    } else {
      await tx.caretakerProfile.update({
        where: { userId: user.id },
        data: { locationId: location.id }
      });
    }

    return location;
  });

  res.json({ location: created });
}
