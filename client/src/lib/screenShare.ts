export interface ScreenShareCaptureResult {
  stream: MediaStream;
  videoTrack: MediaStreamTrack;
  audioTrack: MediaStreamTrack | null;
  hasAudio: boolean;
  displaySurface: string;
  audioInstruction: string | null;
}

/**
 * Google Meet-style screen sharing via getDisplayMedia() with explicit audio detection.
 * Keeps camera and microphone untouched.
 */
export async function startScreenShareCapture(
  includeAudio: boolean
): Promise<ScreenShareCaptureResult> {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    throw new Error(
      'Screen sharing is not supported in this browser or device. Use Local Movie Streaming mode instead.'
    );
  }

  const constraints: DisplayMediaStreamOptions = {
    video: {
      frameRate: { ideal: 30, max: 60 },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
    audio: includeAudio
      ? {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 2,
        }
      : false,
  };

  const stream = await navigator.mediaDevices.getDisplayMedia(constraints);
  const videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('No video track was provided by screen sharing.');
  }

  if ('contentHint' in videoTrack) {
    try {
      videoTrack.contentHint = 'motion';
    } catch {
      // ignore
    }
  }

  const audioTrack = stream.getAudioTracks()[0] ?? null;
  const hasAudio = Boolean(audioTrack);
  const settings = videoTrack.getSettings() as MediaTrackSettings & { displaySurface?: string };
  const displaySurface = settings.displaySurface ?? 'unknown';

  let audioInstruction: string | null = null;
  if (includeAudio && !hasAudio) {
    audioInstruction =
      displaySurface === 'window'
        ? 'Window sharing does not include audio on most operating systems. To share audio, select a Browser Tab with "Share tab audio" enabled, or switch to Local Movie Streaming mode.'
        : 'Shared audio was not captured by your browser/OS. Enable "Share system/tab audio" in the picker or use Local Movie Streaming mode for guaranteed stereo movie sound.';
  }

  return {
    stream,
    videoTrack,
    audioTrack,
    hasAudio,
    displaySurface,
    audioInstruction,
  };
}
