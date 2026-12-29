import type { AudioMixerEngine } from './audioMixer';

export interface CapturedMovieTracks {
  videoTrack: MediaStreamTrack;
  audioTrack: MediaStreamTrack | null;
  captureMethod: 'captureStream+webAudio' | 'captureStream-direct';
  warning: string | null;
}

/**
 * Captures both moving video and original stereo movie audio from the host's local
 * HTMLVideoElement without screen sharing or uploading the movie first.
 */
export async function captureLocalMovieTracks(
  videoEl: HTMLVideoElement,
  audioMixer: AudioMixerEngine,
  expectedHasAudio: boolean
): Promise<CapturedMovieTracks> {
  // Ensure metadata & first video frame are decoded before calling captureStream()
  if (videoEl.readyState < 2) {
    await new Promise<void>((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error('Failed to decode local movie frames for streaming.'));
      };
      const timer = window.setTimeout(() => {
        cleanup();
        resolve();
      }, 4000);
      const cleanup = () => {
        clearTimeout(timer);
        videoEl.removeEventListener('loadeddata', onLoaded);
        videoEl.removeEventListener('canplay', onLoaded);
        videoEl.removeEventListener('error', onErr);
      };
      videoEl.addEventListener('loadeddata', onLoaded);
      videoEl.addEventListener('canplay', onLoaded);
      videoEl.addEventListener('error', onErr);
    });
  }

  const vAny = videoEl as HTMLVideoElement & {
    captureStream?: (fps?: number) => MediaStream;
    mozCaptureStream?: (fps?: number) => MediaStream;
  };

  const captureFn = vAny.captureStream ?? vAny.mozCaptureStream;
  if (typeof captureFn !== 'function') {
    throw new Error(
      'This browser does not support HTMLMediaElement.captureStream(). Please use Chrome, Edge, or Firefox to host directly, or enable the temporary FFmpeg relay fallback.'
    );
  }

  await audioMixer.unlock();

  // Route host movie audio through Web Audio API so:
  // 1. Outbound WebRTC gets pure full-gain stereo audio independent of host's local slider
  // 2. Host hears the movie at their personal volume with zero duplication
  let webAudioTrack: MediaStreamTrack | null = null;
  try {
    webAudioTrack = audioMixer.attachHostMovieElement(videoEl);
  } catch {
    webAudioTrack = null;
  }

  let capturedStream: MediaStream = captureFn.call(videoEl, 30);
  let videoTracks = capturedStream.getVideoTracks();

  // On Android Chrome, captureStream() may yield 0 video tracks until the decoder is nudged once
  if (videoTracks.length === 0) {
    try {
      const wasPaused = videoEl.paused;
      await videoEl.play().catch(() => {});
      await new Promise((r) => setTimeout(r, 180));
      capturedStream = captureFn.call(videoEl, 30);
      videoTracks = capturedStream.getVideoTracks();
      if (wasPaused) {
        videoEl.pause();
        videoEl.currentTime = 0;
      }
    } catch {
      // Handled below
    }
  }

  if (videoTracks.length === 0) {
    throw new Error(
      'Could not capture a video track from this movie file. The video codec may be unsupported by your browser—try the temporary FFmpeg relay.'
    );
  }

  const videoTrack = videoTracks[0];
  if ('contentHint' in videoTrack) {
    try {
      videoTrack.contentHint = 'motion';
    } catch {
      // ignore if read-only
    }
  }

  // Stop any duplicate audio tracks on captureStream when using Web Audio MediaStreamAudioDestinationNode
  let audioTrack: MediaStreamTrack | null = webAudioTrack;
  let captureMethod: CapturedMovieTracks['captureMethod'] = 'captureStream+webAudio';

  if (!audioTrack) {
    const directAudio = capturedStream.getAudioTracks()[0] ?? null;
    audioTrack = directAudio;
    captureMethod = 'captureStream-direct';
  }

  let warning: string | null = null;
  if (!expectedHasAudio) {
    warning =
      'No browser-decodable audio track was detected in this movie file. If your file uses AC3 or DTS audio, switch to the FFmpeg transcode relay.';
  } else if (!audioTrack) {
    throw new Error(
      'Movie audio track could not be captured for streaming. SyncCinema will not silently drop movie sound—please verify audio codec compatibility or use the FFmpeg relay.'
    );
  }

  return {
    videoTrack,
    audioTrack,
    captureMethod,
    warning,
  };
}
