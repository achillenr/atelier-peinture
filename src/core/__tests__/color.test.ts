import { describe, expect, it } from 'vitest';
import {
  buildPaletteQuantizer,
  deltaE,
  deltaE2,
  hexToRgb,
  labToRgb,
  rgbToHex,
  rgbToLab,
} from '../color/color';
import { generateDemoPhoto } from '../samples/demoImages';

describe('Color & CIELAB engine', () => {
  it('performs accurate sRGB <-> CIELAB round-trip conversion using LAB_F_LUT', () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [255, 255, 255],
      [220, 45, 38],
      [34, 168, 92],
      [42, 96, 215],
      [245, 200, 72],
      [130, 128, 126],
      [1, 128, 254],
      [254, 12, 240],
    ];

    for (const [r, g, b] of samples) {
      const [L, a, bb] = rgbToLab(r, g, b);
      const [rr, gg, bbOut] = labToRgb(L, a, bb);
      expect(Math.abs(rr - r)).toBeLessThanOrEqual(1);
      expect(Math.abs(gg - g)).toBeLessThanOrEqual(1);
      expect(Math.abs(bbOut - b)).toBeLessThanOrEqual(1);
    }
  });

  it('satisfies deltaE and deltaE2 identity, symmetry, and consistency', () => {
    const c1 = rgbToLab(200, 80, 50);
    const c2 = rgbToLab(50, 140, 210);
    expect(deltaE(c1[0], c1[1], c1[2], c1[0], c1[1], c1[2])).toBe(0);
    expect(deltaE2(c1[0], c1[1], c1[2], c1[0], c1[1], c1[2])).toBe(0);

    const d12 = deltaE(c1[0], c1[1], c1[2], c2[0], c2[1], c2[2]);
    const d21 = deltaE(c2[0], c2[1], c2[2], c1[0], c1[1], c1[2]);
    const d2Sq = deltaE2(c1[0], c1[1], c1[2], c2[0], c2[1], c2[2]);
    expect(d12).toBeCloseTo(d21, 6);
    expect(d2Sq).toBeCloseTo(d12 * d12, 6);
    expect(d12).toBeGreaterThan(30);
  });

  it('converts hex <-> rgb cleanly and rejects malformed hex', () => {
    expect(rgbToHex(15, 162, 255)).toBe('#0fa2ff');
    expect(hexToRgb('#0fa2ff')).toEqual([15, 162, 255]);
    expect(hexToRgb('e09145')).toEqual([224, 145, 69]);
    expect(hexToRgb('#zzz')).toBeNull();
  });

  it('maps palettes cleanly for graphite, sanguine-chalk, and 32^3 LUT limited-12/24', () => {
    const demo = generateDemoPhoto(64, 48);

    const mapGraphite = buildPaletteQuantizer(demo.rgba, 'graphite');
    const [gr, gg, gb] = mapGraphite(220, 40, 20);
    expect(Math.abs(gr - gg)).toBeLessThanOrEqual(6);
    expect(Math.abs(gb - gg)).toBeLessThanOrEqual(6);

    const mapSanguine = buildPaletteQuantizer(demo.rgba, 'sanguine-chalk');
    const [hr, hg, hb] = mapSanguine(250, 250, 250);
    expect(hr).toBeGreaterThan(235);
    expect(hg).toBeGreaterThan(230);
    expect(hb).toBeGreaterThan(220);

    const mapLim12 = buildPaletteQuantizer(demo.rgba, 'limited-12');
    const distinct12 = new Set<string>();
    for (let i = 0; i < demo.rgba.length; i += 16) {
      const [r, g, b] = mapLim12(demo.rgba[i], demo.rgba[i + 1], demo.rgba[i + 2]);
      distinct12.add(`${r},${g},${b}`);
    }
    expect(distinct12.size).toBeGreaterThan(1);
    expect(distinct12.size).toBeLessThanOrEqual(12);

    const mapLim24 = buildPaletteQuantizer(demo.rgba, 'limited-24');
    const distinct24 = new Set<string>();
    for (let i = 0; i < demo.rgba.length; i += 12) {
      const [r, g, b] = mapLim24(demo.rgba[i], demo.rgba[i + 1], demo.rgba[i + 2]);
      distinct24.add(`${r},${g},${b}`);
    }
    expect(distinct24.size).toBeGreaterThan(1);
    expect(distinct24.size).toBeLessThanOrEqual(24);
  });
});
