import { BloodGroup, ContactMethod } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { getCompatibleDonorGroups } from '../utils/bloodCompatibility.js';
import { haversineDistanceKm } from '../utils/geo.js';

export interface DonorMatchOptions {
  bloodGroup: BloodGroup;
  city?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  onlyAvailable?: boolean;
}

export async function findMatchingDonors(options: DonorMatchOptions) {
  const compatibleGroups = getCompatibleDonorGroups(options.bloodGroup);

  const donors = await prisma.donorProfile.findMany({
    where: {
      bloodGroup: { in: compatibleGroups },
      consentBloodDonation: true,
      ...(options.onlyAvailable !== false ? { isAvailable: true } : {}),
      user: { isActive: true }
    },
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          profileImageUrl: true
        }
      },
      location: true
    }
  });

  const enriched = donors.map((donor) => {
    let distanceKm: number | null = null;
    if (
      options.latitude != null &&
      options.longitude != null &&
      donor.location?.latitude != null &&
      donor.location?.longitude != null
    ) {
      distanceKm = haversineDistanceKm(
        options.latitude,
        options.longitude,
        donor.location.latitude,
        donor.location.longitude
      );
    }

    const cityMatch =
      Boolean(options.city && donor.location?.city) &&
      donor.location!.city!.toLowerCase().includes(options.city!.toLowerCase());

    return {
      donorId: donor.userId,
      fullName: donor.user.fullName,
      bloodGroup: donor.bloodGroup,
      donationType: donor.donationType,
      isAvailable: donor.isAvailable,
      availabilityNote: donor.availabilityNote,
      preferredContact: donor.preferredContact,
      allowPhoneSharing: donor.allowPhoneSharing,
      // Privacy control: never expose personal phone or email publicly in search results
      contactPreview:
        donor.preferredContact === ContactMethod.IN_APP
          ? 'In-app messaging (consent-protected)'
          : donor.allowPhoneSharing
            ? 'Phone sharing enabled upon request acceptance'
            : 'In-app consent required',
      city: donor.location?.city ?? null,
      state: donor.location?.state ?? null,
      distanceKm,
      cityMatch,
      lastDonationDate: donor.lastDonationDate
    };
  });

  enriched.sort((a, b) => {
    if (a.distanceKm != null && b.distanceKm != null) {
      return a.distanceKm - b.distanceKm;
    }
    if (a.cityMatch !== b.cityMatch) {
      return a.cityMatch ? -1 : 1;
    }
    if (a.bloodGroup === options.bloodGroup && b.bloodGroup !== options.bloodGroup) return -1;
    if (b.bloodGroup === options.bloodGroup && a.bloodGroup !== options.bloodGroup) return 1;
    return 0;
  });

  return enriched;
}
