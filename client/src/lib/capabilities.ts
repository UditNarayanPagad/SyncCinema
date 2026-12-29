export interface BrowserCapabilities {
  supportsWebRTC: boolean;
  supportsCaptureStream: boolean;
  supportsDisplayMedia: boolean;
  supportsWebAudio: boolean;
  supportsPiP: boolean;
  supportsWakeLock: boolean;
  supportsSinkId: boolean;
  isMobile: boolean;
  isIOS: boolean;
  canHostDirectStream: boolean;
  browserLabel: string;
  codecs: {
    h264: boolean;
    hevc: boolean;
    vp8: boolean;
    vp9: boolean;
    av1: boolean;
    aac: boolean;
    opus: boolean;
    ac3: boolean;
  };
}

export interface LocalMovieInspection {
  file: File;
  title: string;
  format: string;
  extension: string;
  fileSizeBytes: number;
  duration: number;
  width: number;
  height: number;
  playableInBrowser: boolean;
  hasVideoTrack: boolean;
  hasAudioTrack: boolean;
  audioChannels: number;
  needsFfmpegTranscode: boolean;
  warnings: string[];
  error: string | null;
  objectUrl: string;
}

export function detectBrowserCapabilities(): BrowserCapabilities {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIOS = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isMobile = isIOS || /Android|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);

  const testVideo = document.createElement('video');
  const proto = HTMLVideoElement.prototype as unknown as Record<string, unknown>;
  const supportsCaptureStream =
    typeof proto.captureStream === 'function' || typeof proto.mozCaptureStream === 'function';
  const supportsWebRTC = typeof RTCPeerConnection !== 'undefined';
  const supportsDisplayMedia = Boolean(
    navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function'
  );
  const supportsWebAudio =
    typeof AudioContext !== 'undefined' ||
    typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext !== 'undefined';
  const supportsPiP =
    'pictureInPictureEnabled' in document && Boolean(document.pictureInPictureEnabled);
  const supportsWakeLock = 'wakeLock' in navigator;
  const supportsSinkId = 'setSinkId' in HTMLMediaElement.prototype;

  const canPlay = (mime: string): boolean => {
    const res = testVideo.canPlayType(mime);
    return res === 'probably' || res === 'maybe';
  };

  let browserLabel = 'Desktop Browser';
  if (/Edg\//i.test(ua)) browserLabel = 'Microsoft Edge';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browserLabel = 'Google Chrome';
  else if (/Firefox\//i.test(ua)) browserLabel = 'Mozilla Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) {
    browserLabel = isIOS ? 'Safari (iOS)' : 'Safari (macOS)';
  }

  return {
    supportsWebRTC,
    supportsCaptureStream,
    supportsDisplayMedia,
    supportsWebAudio,
    supportsPiP,
    supportsWakeLock,
    supportsSinkId,
    isMobile,
    isIOS,
    canHostDirectStream: supportsWebRTC && supportsCaptureStream,
    browserLabel,
    codecs: {
      h264: canPlay('video/mp4; codecs="avc1.42E01E"'),
      hevc: canPlay('video/mp4; codecs="hvc1.1.6.L93.B0"'),
      vp8: canPlay('video/webm; codecs="vp8"'),
      vp9: canPlay('video/webm; codecs="vp9"'),
      av1: canPlay('video/mp4; codecs="av01.0.04M.08"'),
      aac: canPlay('audio/mp4; codecs="mp4a.40.2"'),
      opus: canPlay('audio/webm; codecs="opus"'),
      ac3: canPlay('audio/mp4; codecs="ac-3"'),
    },
  };
}

export const SUPPORTED_EXTENSIONS = ['mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v'];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Inspects a locally selected movie file for actual browser video/audio codec compatibility.
 * Never assumes file extension alone guarantees playability.
 */
export async function inspectLocalMovieFile(file: File): Promise<LocalMovieInspection> {
  const objectUrl = URL.createObjectURL(file);
  const extMatch = /\.([a-zA-Z0-9]+)$/.exec(file.name);
  const extension = extMatch ? extMatch[1].toLowerCase() : '';
  const cleanTitle = file.name.replace(/\.[^.]+$/, '');
  const format = file.type || (extension ? `video/${extension}` : 'video/unknown');
  const warnings: string[] = [];

  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', 'true');
  video.src = objectUrl;

  const isNativeContainer = ['mp4', 'webm', 'm4v', 'mov'].includes(extension);

  const result = await new Promise<{
    loaded: boolean;
    duration: number;
    width: number;
    height: number;
    hasAudioTrack: boolean;
    audioProbed: boolean;
    errorMessage: string | null;
  }>((resolve) => {
    let settled = false;
    let metadataTimer: number | null = null;

    const finish = (data: {
      loaded: boolean;
      duration: number;
      width: number;
      height: number;
      hasAudioTrack: boolean;
      audioProbed: boolean;
      errorMessage: string | null;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (metadataTimer !== null) clearTimeout(metadataTimer);
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.onerror = null;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore
      }
      resolve(data);
    };

    const timer = window.setTimeout(() => {
      if (video.readyState >= 1 && video.videoWidth > 0) {
        finish({
          loaded: true,
          duration: Number.isFinite(video.duration) ? video.duration : 0,
          width: video.videoWidth,
          height: video.videoHeight,
          hasAudioTrack: isNativeContainer,
          audioProbed: false,
          errorMessage: null,
        });
        return;
      }
      finish({
        loaded: false,
        duration: 0,
        width: 0,
        height: 0,
        hasAudioTrack: false,
        audioProbed: false,
        errorMessage: 'Timed out inspecting video codecs. Container or codec may be unsupported.',
      });
    }, 8000);

    const probeLoadedVideo = async () => {
      const width = video.videoWidth;
      const height = video.videoHeight;
      const duration = Number.isFinite(video.duration) ? video.duration : 0;

      // Probe actual audio track presence across Chromium, Firefox, and Safari
      let hasAudio = false;
      let audioProbed = false;
      const vAny = video as unknown as {
        mozHasAudio?: boolean;
        webkitAudioDecodedByteCount?: number;
        audioTracks?: { length: number };
        captureStream?: () => MediaStream;
        mozCaptureStream?: () => MediaStream;
      };

      if (typeof vAny.mozHasAudio === 'boolean') {
        hasAudio = vAny.mozHasAudio;
        audioProbed = true;
      } else if (vAny.audioTracks && typeof vAny.audioTracks.length === 'number') {
        hasAudio = vAny.audioTracks.length > 0;
        audioProbed = true;
      }

      if (!hasAudio && typeof vAny.captureStream === 'function') {
        try {
          // Briefly step playback muted to populate decoded audio tracks in Chromium
          await video.play().catch(() => {});
          await new Promise((r) => setTimeout(r, 140));
          const cap = vAny.captureStream();
          if (cap.getAudioTracks().length > 0) {
            hasAudio = true;
            audioProbed = true;
          }
          if (
            typeof vAny.webkitAudioDecodedByteCount === 'number' &&
            vAny.webkitAudioDecodedByteCount > 0
          ) {
            hasAudio = true;
            audioProbed = true;
          }
          cap.getTracks().forEach((t) => t.stop());
          video.pause();
          video.currentTime = 0;
        } catch {
          // Mobile browsers may block detached element play(); handled gracefully below
        }
      }

      if (!hasAudio && typeof vAny.webkitAudioDecodedByteCount === 'number' && vAny.webkitAudioDecodedByteCount > 0) {
        hasAudio = true;
        audioProbed = true;
      }

      // On mobile Chrome where detached element autoplay is deferred, do not falsely flag native MP4/WebM/MOV/M4V as audio-less
      if (!audioProbed && isNativeContainer && width > 0) {
        hasAudio = true;
      }

      finish({
        loaded: true,
        duration,
        width,
        height,
        hasAudioTrack: hasAudio,
        audioProbed,
        errorMessage: null,
      });
    };

    // On mobile browsers (especially Android Chrome), loadedmetadata fires immediately while
    // loadeddata may wait for user interaction. Give loadeddata 1.5s, then resolve cleanly via metadata!
    video.onloadedmetadata = () => {
      if (metadataTimer !== null) clearTimeout(metadataTimer);
      metadataTimer = window.setTimeout(() => {
        if (!settled && video.videoWidth > 0) {
          void probeLoadedVideo();
        }
      }, 1500);
    };

    video.onloadeddata = () => {
      void probeLoadedVideo();
    };

    video.onerror = () => {
      const mediaErr = video.error;
      const reason =
        mediaErr?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
          ? 'Browser cannot decode this container or codec natively (e.g. HEVC, AVI, MKV, AC3/DTS).'
          : 'Failed to decode the selected video file in this browser.';
      finish({
        loaded: false,
        duration: 0,
        width: 0,
        height: 0,
        hasAudioTrack: false,
        audioProbed: false,
        errorMessage: reason,
      });
    };
  });

  const hasVideoTrack = result.loaded && result.width > 0 && result.height > 0;
  let needsFfmpegTranscode = false;
  let error = result.errorMessage;

  if (!result.loaded) {
    needsFfmpegTranscode = true;
  } else if (!hasVideoTrack) {
    needsFfmpegTranscode = true;
    error = 'Unsupported video codec detected (e.g. HEVC/H.265). Video frames could not be decoded.';
  } else if (!result.hasAudioTrack) {
    warnings.push(
      'No browser-decodable audio track detected (could be silent video or unsupported AC3/DTS audio codec).'
    );
  }

  if (extension === 'mkv' || extension === 'avi') {
    warnings.push(
      `.${extension.toUpperCase()} containers often use AC3/DTS audio or HEVC video. If audio is missing, use the FFmpeg transcode relay.`
    );
  }

  return {
    file,
    title: cleanTitle,
    format,
    extension,
    fileSizeBytes: file.size,
    duration: result.duration,
    width: result.width,
    height: result.height,
    playableInBrowser: result.loaded && hasVideoTrack,
    hasVideoTrack,
    hasAudioTrack: result.hasAudioTrack,
    audioChannels: result.hasAudioTrack ? 2 : 0,
    needsFfmpegTranscode,
    warnings,
    error,
    objectUrl,
  };
}
