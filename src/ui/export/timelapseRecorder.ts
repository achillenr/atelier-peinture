interface FrameEntry {
  blob: Blob | null;
}

/**
 * Stores downscaled compressed WebP/JPEG keyframes during live rendering
 * (keeping memory footprint ~8MB instead of ~400MB) and encodes a smooth WebM
 * timelapse video via MediaRecorder.
 */
export class TimelapseStore {
  private frames: FrameEntry[] = [];
  private maxFrames = 140;
  private maxEdge = 800;
  private width = 0;
  private height = 0;
  private scratchCanvas: HTMLCanvasElement | null = null;
  private scratchCtx: CanvasRenderingContext2D | null = null;
  private pendingCaptures: Promise<void>[] = [];
  private generation = 0;

  clear(): void {
    this.generation++;
    this.frames = [];
    this.pendingCaptures = [];
    this.width = 0;
    this.height = 0;
  }

  get frameCount(): number {
    return this.frames.length;
  }

  capture(sourceCanvas: HTMLCanvasElement, force = false): void {
    if (sourceCanvas.width === 0 || sourceCanvas.height === 0) return;

    const scale = Math.min(
      1,
      this.maxEdge / Math.max(sourceCanvas.width, sourceCanvas.height)
    );
    const targetW = Math.max(2, Math.round(sourceCanvas.width * scale));
    const targetH = Math.max(2, Math.round(sourceCanvas.height * scale));

    if (this.width !== targetW || this.height !== targetH) {
      this.clear();
      this.width = targetW;
      this.height = targetH;
    }

    if (!this.scratchCanvas) {
      this.scratchCanvas = document.createElement('canvas');
    }
    if (this.scratchCanvas.width !== targetW || this.scratchCanvas.height !== targetH) {
      this.scratchCanvas.width = targetW;
      this.scratchCanvas.height = targetH;
      this.scratchCtx = this.scratchCanvas.getContext('2d');
    }
    const ctx = this.scratchCtx;
    if (!ctx) return;

    ctx.drawImage(sourceCanvas, 0, 0, targetW, targetH);

    const gen = this.generation;
    const entry: FrameEntry = { blob: null };
    this.frames.push(entry);

    const encodePromise = canvasToCompressedBlob(this.scratchCanvas).then((blob) => {
      if (gen !== this.generation || !blob) return;
      entry.blob = blob;
      if (this.frames.length > this.maxFrames && !force) {
        this.uniformThin();
      }
    });

    this.pendingCaptures.push(encodePromise);
    void encodePromise.finally(() => {
      const idx = this.pendingCaptures.indexOf(encodePromise);
      if (idx >= 0) this.pendingCaptures.splice(idx, 1);
    });
  }

  /**
   * Uniform stride thinning across encoded frames so playback pace
   * stays smooth from start to finish without sudden mid-video speed jumps.
   */
  private uniformThin(): void {
    const encoded = this.frames.filter((f) => f.blob && f.blob.size > 0);
    const pending = this.frames.filter((f) => !f.blob);
    const keepTarget = Math.floor(this.maxFrames * 0.72);
    if (encoded.length <= keepTarget) return;

    const step = (encoded.length - 1) / (keepTarget - 1);
    const next: FrameEntry[] = [];
    let lastPicked = -1;
    for (let i = 0; i < keepTarget; i++) {
      const idx = Math.min(encoded.length - 1, Math.round(i * step));
      if (idx !== lastPicked) {
        next.push(encoded[idx]);
        lastPicked = idx;
      }
    }
    for (const p of pending) next.push(p);
    this.frames = next;
  }

  async exportWebM(targetFps = 24): Promise<Blob> {
    if (this.pendingCaptures.length > 0) {
      await Promise.all([...this.pendingCaptures]);
      this.pendingCaptures = [];
    }

    const validFrames: Blob[] = [];
    for (const f of this.frames) {
      if (f.blob && f.blob.size > 0) validFrames.push(f.blob);
    }
    if (validFrames.length === 0) {
      throw new Error('Aucune étape enregistrée pour le timelapse.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contexte Canvas 2D indisponible.');
    }

    if (
      typeof canvas.captureStream !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      throw new Error(
        'L’enregistrement vidéo WebM n’est pas supporté par ce navigateur.'
      );
    }

    const mimeCandidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const mimeType =
      mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';

    // Adaptive FPS so short Turbo renders still yield >= 2.5s smooth video
    const fps = Math.max(
      10,
      Math.min(targetFps, Math.round(validFrames.length / 2.6))
    );
    const stream = canvas.captureStream(fps);
    const recorder = mimeType
      ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_500_000 })
      : new MediaRecorder(stream, { videoBitsPerSecond: 3_500_000 });

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const donePromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => {
        resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
      };
      recorder.onerror = () => {
        reject(new Error('Erreur lors de l’encodage du timelapse WebM.'));
      };
    });

    try {
      const firstBmp = await createImageBitmap(validFrames[0]);
      ctx.drawImage(firstBmp, 0, 0);
      firstBmp.close();
      recorder.start();

      const frameIntervalMs = Math.max(25, Math.round(1000 / fps));
      for (let i = 0; i < validFrames.length; i++) {
        const bmp = await createImageBitmap(validFrames[i]);
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        await waitMs(frameIntervalMs);
      }

      // Hold final completed artwork for 1.4s at end of timelapse
      const lastBmp = await createImageBitmap(validFrames[validFrames.length - 1]);
      ctx.drawImage(lastBmp, 0, 0);
      lastBmp.close();
      await waitMs(1400);

      recorder.stop();
      return await donePromise;
    } finally {
      stream.getTracks().forEach((t) => t.stop());
    }
  }
}

function canvasToCompressedBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (webp) => {
        if (webp && webp.size > 0) {
          resolve(webp);
          return;
        }
        canvas.toBlob((jpeg) => resolve(jpeg), 'image/jpeg', 0.85);
      },
      'image/webp',
      0.84
    );
  });
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
