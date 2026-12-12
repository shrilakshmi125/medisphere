import { BloodGroup } from '@prisma/client';

/**
 * Red blood cell compatibility mapping:
 * Key = Recipient blood group requiring transfusion
 * Value = Array of compatible donor blood groups
 */
export const COMPATIBLE_DONOR_BLOOD_GROUPS: Record<BloodGroup, BloodGroup[]> = {
  [BloodGroup.O_NEG]: [BloodGroup.O_NEG],
  [BloodGroup.O_POS]: [BloodGroup.O_NEG, BloodGroup.O_POS],
  [BloodGroup.A_NEG]: [BloodGroup.O_NEG, BloodGroup.A_NEG],
  [BloodGroup.A_POS]: [BloodGroup.O_NEG, BloodGroup.O_POS, BloodGroup.A_NEG, BloodGroup.A_POS],
  [BloodGroup.B_NEG]: [BloodGroup.O_NEG, BloodGroup.B_NEG],
  [BloodGroup.B_POS]: [BloodGroup.O_NEG, BloodGroup.O_POS, BloodGroup.B_NEG, BloodGroup.B_POS],
  [BloodGroup.AB_NEG]: [BloodGroup.O_NEG, BloodGroup.A_NEG, BloodGroup.B_NEG, BloodGroup.AB_NEG],
  [BloodGroup.AB_POS]: [
    BloodGroup.O_NEG,
    BloodGroup.O_POS,
    BloodGroup.A_NEG,
    BloodGroup.A_POS,
    BloodGroup.B_NEG,
    BloodGroup.B_POS,
    BloodGroup.AB_NEG,
    BloodGroup.AB_POS
  ]
};

export function getCompatibleDonorGroups(recipientGroup: BloodGroup): BloodGroup[] {
  return COMPATIBLE_DONOR_BLOOD_GROUPS[recipientGroup] ?? [recipientGroup];
}

export function formatBloodGroup(bg: BloodGroup | string): string {
  const map: Record<string, string> = {
    A_POS: 'A+',
    A_NEG: 'A-',
    B_POS: 'B+',
    B_NEG: 'B-',
    AB_POS: 'AB+',
    AB_NEG: 'AB-',
    O_POS: 'O+',
    O_NEG: 'O-'
  };
  return map[bg] ?? bg;
}
