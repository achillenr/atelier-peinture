export interface OrientationFieldResult {
  angleMap: Float32Array;
  coherenceMap: Float32Array;
  gradMag: Float32Array;
  gx: Float32Array;
  gy: Float32Array;
}

/**
 * Separable box blur in-place-safe using a single temporary buffer.
 */
function separableBoxBlur(
  src: Float32Array,
  dst: Float32Array,
  tmp: Float32Array,
  width: number,
  height: number,
  radius: number
): void {
  if (radius <= 0) {
    dst.set(src);
    return;
  }

  // Horizontal pass src -> tmp
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(radius, width - 1); x++) {
      sum += src[row + x];
      count++;
    }
    for (let x = 0; x < width; x++) {
      tmp[row + x] = sum / count;
      const addX = x + radius + 1;
      if (addX < width) {
        sum += src[row + addX];
        count++;
      }
      const remX = x - radius;
      if (remX >= 0) {
        sum -= src[row + remX];
        count--;
      }
    }
  }

  // Vertical pass tmp -> dst
  for (let x = 0; x < width; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(radius, height - 1); y++) {
      sum += tmp[y * width + x];
      count++;
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum / count;
      const addY = y + radius + 1;
      if (addY < height) {
        sum += tmp[addY * width + x];
        count++;
      }
      const remY = y - radius;
      if (remY >= 0) {
        sum -= tmp[remY * width + x];
        count--;
      }
    }
  }
}

function scharrDx(
  ch: Float32Array,
  tl: number,
  tr: number,
  ml: number,
  mr: number,
  bl: number,
  br: number
): number {
  return (3 * ch[tr] + 10 * ch[mr] + 3 * ch[br] - (3 * ch[tl] + 10 * ch[ml] + 3 * ch[bl])) / 32;
}

function scharrDy(
  ch: Float32Array,
  tl: number,
  tc: number,
  tr: number,
  bl: number,
  bc: number,
  br: number
): number {
  return (3 * ch[bl] + 10 * ch[bc] + 3 * ch[br] - (3 * ch[tl] + 10 * ch[tc] + 3 * ch[tr])) / 32;
}

/**
 * Computes Structure Tensor + Edge Tangent Flow (ETF).
 * When `chromaA` and `chromaB` are provided, evaluates the full 3-channel Di Zenzo
 * vector structure tensor so isoluminant color boundaries are detected accurately.
 * Returned `angleMap` stores tangent direction parallel to contours in [-PI, PI].
 */
export function computeOrientationField(
  luminance: Float32Array,
  width: number,
  height: number,
  smoothRadius = 3,
  chromaA?: Float32Array,
  chromaB?: Float32Array
): OrientationFieldResult {
  const n = width * height;
  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  const gradMag = new Float32Array(n);

  const jxx = new Float32Array(n);
  const jxy = new Float32Array(n);
  const jyy = new Float32Array(n);

  const hasChroma = Boolean(
    chromaA && chromaB && chromaA.length === n && chromaB.length === n
  );

  // Scharr operator (3x3) for rotationally accurate image gradients
  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < height - 1 ? y + 1 : height - 1;
    const rowM = ym * width;
    const rowC = y * width;
    const rowP = yp * width;

    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < width - 1 ? x + 1 : width - 1;

      const iTL = rowM + xm;
      const iTC = rowM + x;
      const iTR = rowM + xp;
      const iML = rowC + xm;
      const iMR = rowC + xp;
      const iBL = rowP + xm;
      const iBC = rowP + x;
      const iBR = rowP + xp;

      const dxL = scharrDx(luminance, iTL, iTR, iML, iMR, iBL, iBR);
      const dyL = scharrDy(luminance, iTL, iTC, iTR, iBL, iBC, iBR);

      let xx = dxL * dxL;
      let xy = dxL * dyL;
      let yy = dyL * dyL;

      const idx = rowC + x;
      if (hasChroma) {
        const ca = chromaA!;
        const cb = chromaB!;
        const dxA = scharrDx(ca, iTL, iTR, iML, iMR, iBL, iBR);
        const dyA = scharrDy(ca, iTL, iTC, iTR, iBL, iBC, iBR);
        const dxB = scharrDx(cb, iTL, iTR, iML, iMR, iBL, iBR);
        const dyB = scharrDy(cb, iTL, iTC, iTR, iBL, iBC, iBR);

        const wC = 0.78;
        xx += wC * (dxA * dxA + dxB * dxB);
        xy += wC * (dxA * dyA + dxB * dyB);
        yy += wC * (dyA * dyA + dyB * dyB);

        const g2L = dxL * dxL + dyL * dyL;
        const g2A = wC * (dxA * dxA + dyA * dyA);
        const g2B = wC * (dxB * dxB + dyB * dyB);
        const totalMag = Math.sqrt(g2L + g2A + g2B);
        gradMag[idx] = totalMag;

        let domX = dxL;
        let domY = dyL;
        let maxG2 = g2L;
        if (g2A > maxG2) {
          maxG2 = g2A;
          domX = dxA;
          domY = dyA;
        }
        if (g2B > maxG2) {
          maxG2 = g2B;
          domX = dxB;
          domY = dyB;
        }
        if (maxG2 > 1e-12) {
          const scale = totalMag / Math.sqrt(domX * domX + domY * domY);
          gx[idx] = domX * scale;
          gy[idx] = domY * scale;
        }
      } else {
        gx[idx] = dxL;
        gy[idx] = dyL;
        gradMag[idx] = Math.hypot(dxL, dyL);
      }

      jxx[idx] = xx;
      jxy[idx] = xy;
      jyy[idx] = yy;
    }
  }

  const tmp = new Float32Array(n);
  const sxx = new Float32Array(n);
  const sxy = new Float32Array(n);
  const syy = new Float32Array(n);

  separableBoxBlur(jxx, sxx, tmp, width, height, smoothRadius);
  separableBoxBlur(jxy, sxy, tmp, width, height, smoothRadius);
  separableBoxBlur(jyy, syy, tmp, width, height, smoothRadius);

  const angleMap = new Float32Array(n);
  const coherenceMap = new Float32Array(n);
  const cos2 = new Float32Array(n);
  const sin2 = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const xx = sxx[i];
    const xy = sxy[i];
    const yy = syy[i];

    const trace = xx + yy;
    const diff = xx - yy;
    const disc = Math.sqrt(diff * diff + 4 * xy * xy);

    // Dominant gradient orientation = 0.5 * atan2(2*xy, xx - yy)
    // Tangent along contour = gradAngle + PI/2
    const gradAngle = 0.5 * Math.atan2(2 * xy, diff);
    const tangent = gradAngle + Math.PI * 0.5;

    const coh = trace > 1e-8 ? disc / (trace + 1e-8) : 0;
    coherenceMap[i] = coh;
    angleMap[i] = tangent;

    // Weight strongly by gradient energy/coherence so edges propagate smoothly into flat regions
    const energyWeight = Math.min(1, trace * 120) * (0.15 + coh);
    const w = 1e-4 + energyWeight;
    cos2[i] = Math.cos(2 * tangent) * w;
    sin2[i] = Math.sin(2 * tangent) * w;
  }

  // Smooth the doubled-angle vector field across 2 passes so flat areas inherit nearby contour flow
  const smoothCos2 = new Float32Array(n);
  const smoothSin2 = new Float32Array(n);
  const etfRadius = Math.max(3, smoothRadius + 1);
  separableBoxBlur(cos2, smoothCos2, tmp, width, height, etfRadius);
  separableBoxBlur(sin2, smoothSin2, tmp, width, height, etfRadius);
  separableBoxBlur(smoothCos2, cos2, tmp, width, height, etfRadius);
  separableBoxBlur(smoothSin2, sin2, tmp, width, height, etfRadius);

  const fallbackAngle = 0.36; // Subtle natural diagonal instead of stiff vertical on pure flat areas
  for (let i = 0; i < n; i++) {
    const sc = cos2[i];
    const ss = sin2[i];
    if (sc * sc + ss * ss > 1e-7) {
      angleMap[i] = 0.5 * Math.atan2(ss, sc);
    } else {
      angleMap[i] = fallbackAngle;
    }
  }

  return { angleMap, coherenceMap, gradMag, gx, gy };
}
