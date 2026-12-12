import { describe, expect, it } from 'vitest';
import { BLOOD_GROUP_LABELS } from '../types';

describe('MediSphere Frontend Domain Constants', () => {
  it('defines all 8 standard blood group labels', () => {
    expect(Object.keys(BLOOD_GROUP_LABELS)).toHaveLength(8);
    expect(BLOOD_GROUP_LABELS.O_NEG).toBe('O-');
    expect(BLOOD_GROUP_LABELS.AB_POS).toBe('AB+');
  });
});
