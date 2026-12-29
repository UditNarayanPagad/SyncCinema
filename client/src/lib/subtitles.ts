export interface SubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface SubtitleStyle {
  enabled: boolean;
  fontSizePx: number;
  textColor: string;
  backgroundColor: string;
  backgroundOpacity: number;
  delaySec: number;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  enabled: true,
  fontSizePx: 22,
  textColor: '#FFFFFF',
  backgroundColor: '#09090B',
  backgroundOpacity: 0.72,
  delaySec: 0,
};

/**
 * Converts SRT subtitle text into standard WebVTT format.
 * Also normalizes existing WebVTT files safely.
 */
export function convertSrtOrVttToWebVtt(rawContent: string): string {
  const cleaned = rawContent
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  if (cleaned.startsWith('WEBVTT')) {
    return `${cleaned}\n`;
  }

  // Convert SRT timestamps (00:01:23,450 --> 00:01:26,780) to VTT (00:01:23.450 --> 00:01:26.780)
  const lines = cleaned.split('\n');
  const out: string[] = ['WEBVTT', ''];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    // Skip numeric cue indices directly preceding a timestamp line
    if (/^\d+$/.test(line.trim()) && i + 1 < lines.length && lines[i + 1].includes('-->')) {
      continue;
    }
    if (line.includes('-->')) {
      out.push(line.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2'));
    } else {
      out.push(line);
    }
  }

  return `${out.join('\n')}\n`;
}

function parseTimestampToSeconds(ts: string): number {
  const clean = ts.trim().split(' ')[0].replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]) || 0;
    const m = Number(parts[1]) || 0;
    const s = Number(parts[2]) || 0;
    return h * 3600 + m * 60 + s;
  }
  if (parts.length === 2) {
    const m = Number(parts[0]) || 0;
    const s = Number(parts[1]) || 0;
    return m * 60 + s;
  }
  return Number(clean) || 0;
}

/**
 * Parses WebVTT into structured cues for synced overlay rendering (works seamlessly
 * for both local playback and live WebRTC remote streams where video.currentTime !== movieTime).
 */
export function parseWebVttCues(vttContent: string): SubtitleCue[] {
  const blocks = vttContent
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split(/\n{2,}/);

  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0);
    if (lines.length === 0) continue;
    if (lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) continue;

    let timeIdx = 0;
    if (!lines[0].includes('-->') && lines.length > 1 && lines[1].includes('-->')) {
      timeIdx = 1;
    }
    const timeLine = lines[timeIdx];
    if (!timeLine || !timeLine.includes('-->')) continue;

    const [startRaw, endRaw] = timeLine.split('-->');
    const startSec = parseTimestampToSeconds(startRaw);
    const endSec = parseTimestampToSeconds(endRaw);
    const rawText = lines.slice(timeIdx + 1).join('\n');
    // Strip potentially unsafe tags while preserving clean line breaks
    const safeText = rawText.replace(/<[^>]+>/g, '').trim();

    if (safeText && endSec > startSec) {
      cues.push({ startSec, endSec, text: safeText });
    }
  }

  return cues.sort((a, b) => a.startSec - b.startSec);
}

export function getActiveSubtitleCues(
  cues: SubtitleCue[],
  movieTimeSec: number,
  delaySec: number
): SubtitleCue[] {
  const adjustedTime = movieTimeSec - delaySec;
  if (adjustedTime < 0) return [];
  return cues.filter((c) => adjustedTime >= c.startSec && adjustedTime <= c.endSec);
}
