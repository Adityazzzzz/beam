export type ScanFilter = "magic" | "bw" | "color" | "original";

export interface NormPoint {
  x: number; // 0..1
  y: number; // 0..1
}

// [topLeft, topRight, bottomRight, bottomLeft]
export type ScanQuad = [NormPoint, NormPoint, NormPoint, NormPoint];

export const DEFAULT_QUAD: ScanQuad = [
  { x: 0.06, y: 0.06 },
  { x: 0.94, y: 0.06 },
  { x: 0.94, y: 0.94 },
  { x: 0.06, y: 0.94 },
];

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image"));
    img.src = src;
  });
}

/**
 * Estimates bright/contrasting paper bounds inside an image to auto-crop margins.
 */
export async function detectDocumentQuad(src: string): Promise<ScanQuad> {
  try {
    const img = await loadImageElement(src);
    const aw = 160;
    const ah = Math.max(90, Math.round((img.height / Math.max(1, img.width)) * aw));
    const canvas = document.createElement("canvas");
    canvas.width = aw;
    canvas.height = ah;
    const ctx = canvas.getContext("2d");
    if (!ctx) return DEFAULT_QUAD;
    ctx.drawImage(img, 0, 0, aw, ah);
    const { data } = ctx.getImageData(0, 0, aw, ah);

    // Measure outer border mean luminance (likely desk/background)
    let borderSum = 0;
    let borderCnt = 0;
    const luma = new Float32Array(aw * ah);
    for (let y = 0; y < ah; y++) {
      for (let x = 0; x < aw; x++) {
        const i = (y * aw + x) * 4;
        const l = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
        luma[y * aw + x] = l;
        if (x < 4 || x >= aw - 4 || y < 4 || y >= ah - 4) {
          borderSum += l;
          borderCnt++;
        }
      }
    }
    const borderMean = borderSum / Math.max(1, borderCnt);

    // Compute gradient + paper-brightness mask
    const isDarkDesk = borderMean < 145;
    let minX = aw;
    let maxX = 0;
    let minY = ah;
    let maxY = 0;
    let hits = 0;

    for (let y = 2; y < ah - 2; y++) {
      for (let x = 2; x < aw - 2; x++) {
        const idx = y * aw + x;
        const l = luma[idx];
        const gx = Math.abs(luma[idx + 1] - luma[idx - 1]);
        const gy = Math.abs(luma[idx + aw] - luma[idx - aw]);
        const grad = gx + gy;
        const looksLikePaper = isDarkDesk
          ? l > Math.min(185, borderMean + 32)
          : grad > 28 || Math.abs(l - borderMean) > 26;
        if (looksLikePaper) {
          hits++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (hits < aw * ah * 0.08) return DEFAULT_QUAD;

    const padX = 0.025;
    const padY = 0.025;
    const left = Math.max(0.02, minX / aw - padX);
    const right = Math.min(0.98, maxX / aw + padX);
    const top = Math.max(0.02, minY / ah - padY);
    const bottom = Math.min(0.98, maxY / ah + padY);

    if (right - left < 0.25 || bottom - top < 0.25) return DEFAULT_QUAD;

    return [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ];
  } catch {
    return DEFAULT_QUAD;
  }
}

export async function rotateDataUrl90(src: string): Promise<string> {
  const img = await loadImageElement(src);
  const canvas = document.createElement("canvas");
  canvas.width = img.height;
  canvas.height = img.width;
  const ctx = canvas.getContext("2d");
  if (!ctx) return src;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  return canvas.toDataURL("image/jpeg", 0.92);
}

/**
 * Applies quad perspective/bilinear crop + document contrast cleanup filter.
 */
export async function renderScannedPage(
  rawDataUrl: string,
  quad: ScanQuad,
  filter: ScanFilter,
  maxWidth = 1480
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImageElement(rawDataUrl);
  const sw = img.width;
  const sh = img.height;

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = sw;
  srcCanvas.height = sh;
  const sctx = srcCanvas.getContext("2d");
  if (!sctx) throw new Error("Canvas unavailable");
  sctx.drawImage(img, 0, 0);
  const srcImg = sctx.getImageData(0, 0, sw, sh);
  const sData = srcImg.data;

  const [tl, tr, br, bl] = quad;
  const topW = Math.hypot((tr.x - tl.x) * sw, (tr.y - tl.y) * sh);
  const botW = Math.hypot((br.x - bl.x) * sw, (br.y - bl.y) * sh);
  const leftH = Math.hypot((bl.x - tl.x) * sw, (bl.y - tl.y) * sh);
  const rightH = Math.hypot((br.x - tr.x) * sw, (br.y - tr.y) * sh);

  let outW = Math.max(240, Math.round(Math.max(topW, botW)));
  let outH = Math.max(240, Math.round(Math.max(leftH, rightH)));
  if (outW > maxWidth) {
    const ratio = maxWidth / outW;
    outW = maxWidth;
    outH = Math.max(240, Math.round(outH * ratio));
  }

  const outCanvas = document.createElement("canvas");
  outCanvas.width = outW;
  outCanvas.height = outH;
  const octx = outCanvas.getContext("2d");
  if (!octx) throw new Error("Canvas unavailable");

  const outImg = octx.createImageData(outW, outH);
  const d = outImg.data;

  const tlx = tl.x * (sw - 1);
  const tly = tl.y * (sh - 1);
  const trx = tr.x * (sw - 1);
  const try_ = tr.y * (sh - 1);
  const brx = br.x * (sw - 1);
  const bry = br.y * (sh - 1);
  const blx = bl.x * (sw - 1);
  const bly = bl.y * (sh - 1);

  for (let y = 0; y < outH; y++) {
    const v = outH > 1 ? y / (outH - 1) : 0;
    const invV = 1 - v;
    for (let x = 0; x < outW; x++) {
      const u = outW > 1 ? x / (outW - 1) : 0;
      const invU = 1 - u;

      const sx = invU * invV * tlx + u * invV * trx + u * v * brx + invU * v * blx;
      const sy = invU * invV * tly + u * invV * try_ + u * v * bry + invU * v * bly;

      const x0 = Math.max(0, Math.min(sw - 1, sx | 0));
      const y0 = Math.max(0, Math.min(sh - 1, sy | 0));
      const x1 = Math.min(sw - 1, x0 + 1);
      const y1 = Math.min(sh - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;

      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const oi = (y * outW + x) * 4;
      d[oi] = sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11;
      d[oi + 1] = sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11;
      d[oi + 2] = sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11;
      d[oi + 3] = 255;
    }
  }

  if (filter !== "original") {
    applyDocumentFilter(d, outW, outH, filter);
  }

  octx.putImageData(outImg, 0, 0);
  return {
    dataUrl: outCanvas.toDataURL("image/jpeg", 0.88),
    width: outW,
    height: outH,
  };
}

function applyDocumentFilter(d: Uint8ClampedArray, w: number, h: number, filter: ScanFilter) {
  const total = w * h;
  if (filter === "color") {
    for (let i = 0; i < d.length; i += 4) {
      const avg = (d[i] + d[i + 1] + d[i + 2]) / 3;
      const r = avg + (d[i] - avg) * 1.25;
      const g = avg + (d[i + 1] - avg) * 1.25;
      const b = avg + (d[i + 2] - avg) * 1.25;
      d[i] = Math.min(255, Math.max(0, (r - 12) * 1.12));
      d[i + 1] = Math.min(255, Math.max(0, (g - 12) * 1.12));
      d[i + 2] = Math.min(255, Math.max(0, (b - 12) * 1.12));
    }
    return;
  }

  // Coarse grid background illumination estimation (removes desk/hand shadows cleanly!)
  const gw = 28;
  const gh = 28;
  const cellMax = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    const yStart = Math.floor((gy * h) / gh);
    const yEnd = Math.floor(((gy + 1) * h) / gh);
    for (let gx = 0; gx < gw; gx++) {
      const xStart = Math.floor((gx * w) / gw);
      const xEnd = Math.floor(((gx + 1) * w) / gw);
      let topLuma = 120;
      const stepY = Math.max(1, Math.floor((yEnd - yStart) / 6));
      const stepX = Math.max(1, Math.floor((xEnd - xStart) / 6));
      for (let y = yStart; y < yEnd; y += stepY) {
        for (let x = xStart; x < xEnd; x += stepX) {
          const i = (y * w + x) * 4;
          const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
          if (l > topLuma) topLuma = l;
        }
      }
      cellMax[gy * gw + gx] = Math.max(85, topLuma);
    }
  }

  const getLocalBg = (x: number, y: number) => {
    const fx = (x / Math.max(1, w)) * (gw - 1);
    const fy = (y / Math.max(1, h)) * (gh - 1);
    const x0 = Math.min(gw - 1, fx | 0);
    const y0 = Math.min(gh - 1, fy | 0);
    const x1 = Math.min(gw - 1, x0 + 1);
    const y1 = Math.min(gh - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const a = cellMax[y0 * gw + x0] * (1 - tx) + cellMax[y0 * gw + x1] * tx;
    const b = cellMax[y1 * gw + x0] * (1 - tx) + cellMax[y1 * gw + x1] * tx;
    return a * (1 - ty) + b * ty;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const bg = getLocalBg(x, y);
      const scale = 252 / bg;

      if (filter === "bw") {
        const lum = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) * scale;
        // High-contrast ink & clean white paper curve
        const clean = lum > 205 ? 255 : lum < 95 ? lum * 0.35 : (lum - 95) * (255 / 110);
        const c = Math.max(0, Math.min(255, clean));
        d[i] = c;
        d[i + 1] = c;
        d[i + 2] = c;
      } else {
        // Magic Clean: preserve color ink/highlights while whitening paper background
        for (let c = 0; c < 3; c++) {
          let v = d[i + c] * scale;
          if (v > 210) v = 255 - (255 - v) * 0.25;
          else if (v < 130) v = Math.max(0, v * 0.84);
          d[i + c] = Math.max(0, Math.min(255, v));
        }
      }
    }
  }
  void total;
}
