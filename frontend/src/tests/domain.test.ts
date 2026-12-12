import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import path from 'node:path';
import { BLOOD_GROUP_LABELS } from '../types';
import { assetPaths } from '../assets';

describe('MediSphere Frontend Domain Constants', () => {
  it('defines all 8 standard blood group labels', () => {
    expect(Object.keys(BLOOD_GROUP_LABELS)).toHaveLength(8);
    expect(BLOOD_GROUP_LABELS.O_NEG).toBe('O-');
    expect(BLOOD_GROUP_LABELS.AB_POS).toBe('AB+');
  });

  describe('MediSphere Asset Inventory', () => {
    it('keeps every referenced healthcare illustration unique and available', () => {
      expect(new Set(assetPaths).size).toBe(assetPaths.length);
      const publicDirectory = fs.existsSync(path.resolve(process.cwd(), 'public'))
        ? path.resolve(process.cwd(), 'public')
        : path.resolve(process.cwd(), 'frontend', 'public');
      for (const assetPath of assetPaths) {
        expect(fs.existsSync(path.resolve(publicDirectory, assetPath.slice(1)))).toBe(true);
      }
    });
  });
});
