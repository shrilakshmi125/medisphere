import { describe, it, expect } from 'vitest';
import { BloodGroup } from '@prisma/client';
import { formatBloodGroup, getCompatibleDonorGroups } from '../utils/bloodCompatibility.js';
import { haversineDistanceKm } from '../utils/geo.js';

describe('MediSphere Core Domain Utilities', () => {
  it('computes accurate RBC blood group compatibility', () => {
    expect(getCompatibleDonorGroups(BloodGroup.O_NEG)).toEqual([BloodGroup.O_NEG]);
    expect(getCompatibleDonorGroups(BloodGroup.AB_POS)).toHaveLength(8);
    expect(getCompatibleDonorGroups(BloodGroup.A_POS)).toEqual([
      BloodGroup.O_NEG,
      BloodGroup.O_POS,
      BloodGroup.A_NEG,
      BloodGroup.A_POS
    ]);
    expect(formatBloodGroup(BloodGroup.AB_NEG)).toBe('AB-');
  });

  it('computes accurate Haversine distance in kilometers', () => {
    // Bengaluru to Mysuru ~127-140 km straight line
    const dist = haversineDistanceKm(12.9716, 77.5946, 12.2958, 76.6394);
    expect(dist).toBeGreaterThan(120);
    expect(dist).toBeLessThan(145);
    expect(haversineDistanceKm(12.9716, 77.5946, 12.9716, 77.5946)).toBe(0);
  });
});
