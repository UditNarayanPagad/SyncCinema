/**
 * Lightweight real-time Camera Background Blur pipeline using Canvas2D compositing.
 * Soft-blurs the peripheral background while preserving a sharp portrait oval for the speaker,
 * with zero heavy external ML downloads and full offline reliability.
 */
export class BackgroundBlurProcessor {
  private canvas: HTMLCanvasElement;
  private blurCanvas: HTMLCanvasElement;
  private video: HTMLVideoElement;
  private rafId: number | null = null;
  private outputStream: MediaStream | null = null;
  private active = false;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.blurCanvas = document.createElement('canvas');
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
  }

  static isSupported(): boolean {
    const test = document.createElement('canvas');
    const ctx = test.getContext('2d');
    return Boolean(ctx && typeof test.captureStream === 'function' && 'filter' in ctx);
  }

  async start(rawCameraTrack: MediaStreamTrack): Promise<MediaStreamTrack> {
    this.stop();
    const settings = rawCameraTrack.getSettings();
    const w = settings.width && settings.width > 0 ? Math.min(settings.width, 640) : 640;
    const h = settings.height && settings.height > 0 ? Math.min(settings.height, 360) : 360;

    this.canvas.width = w;
    this.canvas.height = h;
    this.blurCanvas.width = w;
    this.blurCanvas.height = h;

    this.video.srcObject = new MediaStream([rawCameraTrack]);
    await this.video.play().catch(() => {});

    const ctx = this.canvas.getContext('2d');
    const blurCtx = this.blurCanvas.getContext('2d');
    if (!ctx || !blurCtx) {
      return rawCameraTrack;
    }

    this.active = true;
    let lastDraw = 0;

    const render = (ts: number) => {
      if (!this.active) return;
      this.rafId = requestAnimationFrame(render);
      if (ts - lastDraw < 40) return; // ~25 fps
      lastDraw = ts;

      if (this.video.readyState < 2) return;

      // 1. Render blurred full frame onto blurCanvas
      blurCtx.save();
      blurCtx.filter = 'blur(14px)';
      blurCtx.drawImage(this.video, 0, 0, w, h);
      blurCtx.restore();

      // 2. Draw blurred background onto output canvas
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(this.blurCanvas, 0, 0, w, h);

      // 3. Composite crisp foreground portrait center with feathered radial clip
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(w * 0.5, h * 0.52, w * 0.3, h * 0.44, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(this.video, 0, 0, w, h);
      ctx.restore();
    };

    this.rafId = requestAnimationFrame(render);
    this.outputStream = this.canvas.captureStream(25);
    return this.outputStream.getVideoTracks()[0] ?? rawCameraTrack;
  }

  stop(): void {
    this.active = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.outputStream?.getTracks().forEach((t) => t.stop());
    this.outputStream = null;
    this.video.pause();
    this.video.srcObject = null;
  }
}
