import { clampByte } from '../color/color';
import type { DemoImageData } from '../types';

function hashPixel(x: number, y: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return (((n ^ (n >>> 16)) >>> 0) / 4294967296) - 0.5;
}

function smoothNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hashPixel(ix, iy) + 0.5;
  const b = hashPixel(ix + 1, iy) + 0.5;
  const c = hashPixel(ix, iy + 1) + 0.5;
  const d = hashPixel(ix + 1, iy + 1) + 0.5;
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

/**
 * Generates a realistic photographic-like scene (twilight sky gradient, sun glow,
 * rippled water reflections, 3D-shaded ceramic sphere/vase, cast shadow, and subtle sensor grain)
 * without external assets. Classifies reliably as 'photo'.
 */
export function generateDemoPhoto(width = 480, height = 360): DemoImageData {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const horizonY = height * 0.56;
  const sunX = width * 0.64;
  const sunY = height * 0.34;
  const sphereX = width * 0.38;
  const sphereY = height * 0.62;
  const sphereR = Math.min(width, height) * 0.22;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const v = y / height;
      let r = 0;
      let g = 0;
      let b = 0;

      if (y < horizonY) {
        // Twilight sky gradient + distant atmospheric hills
        const skyT = y / horizonY;
        r = 26 + skyT * 195;
        g = 40 + skyT * 105;
        b = 92 + (1 - skyT) * 70 - skyT * 20;

        // Warm golden sun glow
        const ds = Math.hypot((x - sunX) / width, (y - sunY) / height);
        const sunCore = Math.exp(-ds * ds * 95);
        const sunHalo = Math.exp(-ds * 4.5);
        r += sunHalo * 85 + sunCore * 140;
        g += sunHalo * 52 + sunCore * 130;
        b += sunHalo * 18 + sunCore * 90;

        // Soft wispy clouds
        const cloud = smoothNoise(u * 6.5, v * 12.0) * 0.65 + smoothNoise(u * 14, v * 26) * 0.35;
        if (cloud > 0.55) {
          const cf = (cloud - 0.55) * 1.4;
          r = r * (1 - cf * 0.35) + 235 * cf * 0.35;
          g = g * (1 - cf * 0.35) + 170 * cf * 0.35;
          b = b * (1 - cf * 0.35) + 145 * cf * 0.35;
        }

        // Distant mountain silhouette with atmospheric haze
        const mtnH =
          horizonY -
          height *
            (0.05 +
              0.04 * Math.sin(u * 5.2 + 0.7) +
              0.025 * smoothNoise(u * 12, 2.5));
        if (y > mtnH) {
          const depth = (y - mtnH) / (height * 0.12);
          r = 46 + depth * 28;
          g = 48 + depth * 22;
          b = 76 + depth * 18;
        }
      } else {
        // Rippled water / textured studio surface
        const waterT = (y - horizonY) / (height - horizonY);
        const ripple =
          Math.sin(v * 95 + smoothNoise(u * 18, v * 40) * 5) * 0.5 + 0.5;
        r = 32 + (1 - waterT) * 75 + ripple * 16;
        g = 44 + (1 - waterT) * 52 + ripple * 14;
        b = 68 + (1 - waterT) * 44 + ripple * 20;

        // Sun reflection column on water
        const dxSun = Math.abs(x - sunX) / (width * (0.04 + waterT * 0.14));
        const glint = Math.exp(-dxSun * dxSun) * (0.45 + 0.55 * ripple);
        r += glint * 170;
        g += glint * 125;
        b += glint * 55;
      }

      // Soft cast shadow on water/table from ceramic sphere
      const shadowDx = (x - (sphereX - sphereR * 0.55)) / (sphereR * 1.45);
      const shadowDy = (y - (sphereY + sphereR * 0.72)) / (sphereR * 0.36);
      const shadowD = shadowDx * shadowDx + shadowDy * shadowDy;
      if (shadowD < 1.3 && y > sphereY + sphereR * 0.25) {
        const sf = Math.exp(-shadowD * 2.2) * 0.55;
        r *= 1 - sf;
        g *= 1 - sf;
        b *= 1 - sf * 0.85;
      }

      // 3D Phong-shaded glazed ceramic sphere
      const dx = x - sphereX;
      const dy = y - sphereY;
      const d = Math.hypot(dx, dy);
      if (d <= sphereR) {
        const nx = dx / sphereR;
        const ny = dy / sphereR;
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));

        // Light coming from golden sun (upper right)
        const lx = 0.62;
        const ly = -0.52;
        const lz = 0.58;
        const diff = Math.max(0, nx * lx + ny * ly + nz * lz);

        // Specular highlight
        const hx = lx;
        const hy = ly;
        const hz = lz + 1;
        const hLen = Math.hypot(hx, hy, hz);
        const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen);
        const spec = Math.pow(ndh, 38);

        // Subtle terracotta / warm ceramic marbling
        const marble = smoothNoise(u * 18, v * 18) * 18;
        const rimBounce = Math.max(0, -nx * 0.4 + ny * 0.5) * 0.35;

        const baseR = 178 + marble;
        const baseG = 82 + marble * 0.5;
        const baseB = 64 + marble * 0.4;

        const sphereRCol =
          baseR * (0.18 + diff * 0.86) + rimBounce * 75 + spec * 235;
        const sphereGCol =
          baseG * (0.18 + diff * 0.82) + rimBounce * 85 + spec * 215;
        const sphereBCol =
          baseB * (0.22 + diff * 0.76) + rimBounce * 115 + spec * 185;

        // Smooth edge anti-aliasing
        const aa = d > sphereR - 1.5 ? Math.max(0, (sphereR - d) / 1.5) : 1;
        r = r * (1 - aa) + sphereRCol * aa;
        g = g * (1 - aa) + sphereGCol * aa;
        b = b * (1 - aa) + sphereBCol * aa;
      }

      // Subtle natural photographic sensor micro-grain
      const grain = hashPixel(x, y) * 5.2;
      const idx = (y * width + x) * 4;
      rgba[idx] = clampByte(r + grain);
      rgba[idx + 1] = clampByte(g + grain);
      rgba[idx + 2] = clampByte(b + grain);
      rgba[idx + 3] = 255;
    }
  }

  return {
    id: 'demo-photo',
    name: 'Nature morte crépusculaire (Photo)',
    description:
      'Scène photoréaliste synthétique : dégradés continus, reflets spéculaires et texture naturelle.',
    width,
    height,
    rgba,
  };
}

/**
 * Generates a crisp non-photorealistic graphic illustration (flat color regions,
 * stylized sun & geometric hills, botanical flower with razor-sharp dark ink outlines).
 * Classifies reliably as 'illustration'.
 */
export function generateDemoIllustration(width = 480, height = 360): DemoImageData {
  const rgba = new Uint8ClampedArray(width * height * 4);

  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    const o = (y * width + x) * 4;
    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
    rgba[o + 3] = 255;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const v = y / height;

      // Crisp 3-band flat graphic sky
      let r = 247;
      let g = 236;
      let b = 212;
      if (v > 0.25 && v <= 0.45) {
        r = 244;
        g = 216;
        b = 178;
      } else if (v > 0.45) {
        r = 232;
        g = 192;
        b = 152;
      }

      // Bold flat sun disc with crisp ink outline
      const sunDx = x - width * 0.72;
      const sunDy = y - height * 0.28;
      const sunD = Math.hypot(sunDx, sunDy);
      const sunR = Math.min(width, height) * 0.14;
      if (sunD <= sunR + 2.5) {
        if (sunD >= sunR - 2.0) {
          r = 26;
          g = 24;
          b = 32;
        } else {
          r = 238;
          g = 108;
          b = 64;
        }
      }

      // Flat geometric back hill
      const hillBackY = height * (0.58 - 0.11 * Math.sin(u * Math.PI * 1.15));
      if (y >= hillBackY) {
        if (Math.abs(y - hillBackY) < 2.2) {
          r = 26;
          g = 24;
          b = 32;
        } else {
          r = 72;
          g = 138;
          b = 142;
        }
      }

      // Flat foreground meadow
      const hillFrontY = height * (0.68 + 0.06 * Math.cos(u * Math.PI * 1.6));
      if (y >= hillFrontY) {
        if (Math.abs(y - hillFrontY) < 2.5) {
          r = 26;
          g = 24;
          b = 32;
        } else {
          r = 56;
          g = 112;
          b = 88;
        }
      }

      // Stylized botanical tulip stem
      const stemX = width * 0.36 + Math.sin(v * 4) * (width * 0.015);
      if (v >= 0.46 && v <= 0.88) {
        const sd = Math.abs(x - stemX);
        if (sd <= width * 0.015) {
          if (sd >= width * 0.01) {
            r = 26;
            g = 24;
            b = 32;
          } else {
            r = 78;
            g = 166;
            b = 98;
          }
        }
      }

      // Left & right stylized flat leaves
      const leafDx = (x - (width * 0.36 - width * 0.07)) / (width * 0.085);
      const leafDy = (y - height * 0.72) / (height * 0.042);
      const leafVal = (leafDx + leafDy * 0.45) ** 2 + (leafDy - leafDx * 0.3) ** 2;
      if (leafVal <= 1.0) {
        if (leafVal >= 0.78) {
          r = 26;
          g = 24;
          b = 32;
        } else {
          r = 96;
          g = 186;
          b = 104;
        }
      }

      // Stylized cobalt vase/pot at base
      const potTop = height * 0.76;
      const potBot = height * 0.94;
      if (y >= potTop && y <= potBot) {
        const pt = (y - potTop) / (potBot - potTop);
        const halfW = width * (0.095 - pt * 0.025);
        const pd = Math.abs(x - width * 0.36);
        if (pd <= halfW) {
          if (pd >= halfW - 2.8 || y - potTop < 2.8 || potBot - y < 2.8) {
            r = 26;
            g = 24;
            b = 32;
          } else if (x < width * 0.36) {
            r = 54;
            g = 94;
            b = 168;
          } else {
            // Cel-shaded darker right half
            r = 38;
            g = 66;
            b = 128;
          }
        }
      }

      // Stylized blossom head (two crisp cel-shaded petals)
      const headCx = width * 0.36;
      const headCy = height * 0.4;
      const fx = (x - headCx) / (width * 0.09);
      const fy = (y - headCy) / (height * 0.11);
      const petalD = fx * fx + fy * fy;
      if (petalD <= 1.0 && !(fy < -0.35 && Math.abs(fx) < 0.35)) {
        if (petalD >= 0.8 || (fy < -0.25 && Math.abs(fx) < 0.42)) {
          r = 26;
          g = 24;
          b = 32;
        } else if (fx < 0.15) {
          r = 230;
          g = 72;
          b = 88;
        } else {
          r = 184;
          g = 48;
          b = 68;
        }
      }

      setPx(x, y, r, g, b);
    }
  }

  return {
    id: 'demo-illustration',
    name: 'Illustration Botanique (Graphique)',
    description:
      'Illustration non-photoréaliste synthétique : aplats francs, ombrage cel-shading et contours nets.',
    width,
    height,
    rgba,
  };
}
