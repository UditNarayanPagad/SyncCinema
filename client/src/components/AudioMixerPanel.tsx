import {
  AlertTriangle,
  Film,
  Headphones,
  Monitor,
  Sliders,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type { Participant } from '@shared/types';
import type { AudioMixerSettings, AudioMixerTelemetry } from '../lib/audioMixer';
import { AvatarBadge } from './AvatarBadge';

interface AudioMixerPanelProps {
  open: boolean;
  onClose: () => void;
  settings: AudioMixerSettings;
  telemetry: AudioMixerTelemetry;
  participants: Participant[];
  localParticipantId: string;
  audioOutputs: MediaDeviceInfo[];
  supportsSinkId: boolean;
  onChangeSettings: (patch: Partial<AudioMixerSettings>) => void;
  onChangeParticipantVolume: (participantId: string, volume: number) => void;
}

export function AudioMixerPanel({
  open,
  onClose,
  settings,
  telemetry,
  participants,
  localParticipantId,
  audioOutputs,
  supportsSinkId,
  onChangeSettings,
  onChangeParticipantVolume,
}: AudioMixerPanelProps) {
  if (!open) return null;

  const remoteParticipants = participants.filter((p) => p.id !== localParticipantId);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end bg-black/45 backdrop-blur-xs sm:items-center sm:p-6">
      <div
        id="audio-mixer-panel"
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#18181B] border border-white/10 shadow-cinema overflow-hidden flex flex-col max-h-[88vh]"
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#8B5CF6]/20 text-[#8B5CF6]">
              <Sliders size={18} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Audio Mixer</h2>
              <p className="text-[11px] text-zinc-400">
                Personal mix only—never affects what other participants hear.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            aria-label="Close audio mixer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {telemetry.echoWarning && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
              <Headphones size={16} className="mt-0.5 shrink-0 text-amber-400" />
              <div>
                <div className="font-semibold">Possible Speaker Echo Detected</div>
                <p className="mt-0.5 text-amber-200/85">
                  We recommend using headphones when your microphone is active so movie sound does
                  not bleed back into the call.
                </p>
              </div>
            </div>
          )}

          {/* Core Buses */}
          <div className="space-y-4">
            <MixerSlider
              id="mixer-master-volume"
              icon={<Volume2 size={15} className="text-white" />}
              label="Master Volume"
              value={settings.masterVolume}
              onChange={(v) => onChangeSettings({ masterVolume: v })}
            />

            <MixerSlider
              id="mixer-movie-volume"
              icon={<Film size={15} className="text-[#8B5CF6]" />}
              label="Movie Audio (Stereo)"
              value={settings.movieVolume}
              level={telemetry.movieAudioLevel}
              onChange={(v) => onChangeSettings({ movieVolume: v })}
            />

            <MixerSlider
              id="mixer-voice-volume"
              icon={<Users size={15} className="text-emerald-400" />}
              label="Voice Chat Volume"
              value={settings.voiceVolume}
              onChange={(v) => onChangeSettings({ voiceVolume: v })}
            />

            <MixerSlider
              id="mixer-screen-volume"
              icon={<Monitor size={15} className="text-[#EC4899]" />}
              label="Shared Screen Audio"
              value={settings.screenAudioVolume}
              level={telemetry.screenAudioLevel}
              onChange={(v) => onChangeSettings({ screenAudioVolume: v })}
            />
          </div>

          {/* Auto-Duck Toggle */}
          <div className="rounded-2xl bg-[#111114] border border-white/5 p-4 space-y-3">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-white">Auto-Lower Movie When Friends Speak</div>
                <div className="text-xs text-zinc-400">
                  Smoothly dips movie audio while someone talks and restores it automatically.
                </div>
              </div>
              <input
                id="mixer-auto-duck-toggle"
                type="checkbox"
                checked={settings.autoDuckMovie}
                onChange={(e) => onChangeSettings({ autoDuckMovie: e.target.checked })}
                className="h-4 w-4 accent-[#8B5CF6]"
              />
            </label>

            <div className="h-px bg-white/5" />

            <div className="text-[11px] text-zinc-400 flex items-center gap-1.5">
              <AlertTriangle size={12} className="text-[#8B5CF6] shrink-0" />
              Echo cancellation &amp; noise suppression run on microphones only—movie audio stays
              pure stereo.
            </div>
          </div>

          {/* Speaker Output Selector */}
          {supportsSinkId && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                Speaker / Headphone Output
              </label>
              <select
                value={settings.sinkDeviceId}
                onChange={(e) => onChangeSettings({ sinkDeviceId: e.target.value })}
                className="cinema-input py-2.5 text-xs"
              >
                <option value="default">System Default Output</option>
                {audioOutputs.map((d, idx) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Audio Output ${idx + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Individual Participant Volumes */}
          <div>
            <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Individual Participants ({remoteParticipants.length})
            </h3>
            {remoteParticipants.length === 0 ? (
              <p className="rounded-xl bg-[#111114] px-4 py-3 text-xs text-zinc-500">
                No other participants in the room yet.
              </p>
            ) : (
              <div className="space-y-3">
                {remoteParticipants.map((p) => {
                  const vol = settings.participantVolumes[p.id] ?? 1;
                  const speaking = telemetry.speakingParticipantIds.includes(p.id);
                  return (
                    <div
                      key={p.id}
                      className="rounded-xl bg-[#111114] border border-white/5 px-3.5 py-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <AvatarBadge
                            name={p.displayName}
                            avatarId={p.avatarId}
                            size="xs"
                            speaking={speaking}
                          />
                          <span className="truncate text-xs font-medium text-white">
                            {p.displayName}
                          </span>
                        </div>
                        <span className="font-mono text-xs text-zinc-400">
                          {Math.round(vol * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={vol}
                        onChange={(e) => onChangeParticipantVolume(p.id, Number(e.target.value))}
                        className="cinema-slider mt-2 w-full"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function MixerSlider({
  id,
  icon,
  label,
  value,
  level,
  onChange,
}: {
  id: string;
  icon: React.ReactNode;
  label: string;
  value: number;
  level?: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="rounded-2xl bg-[#111114] border border-white/5 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="flex items-center gap-2 text-xs font-medium text-zinc-200">
          {icon}
          {label}
        </label>
        <span className="font-mono text-xs font-semibold text-white">
          {Math.round(value * 100)}%
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="cinema-slider mt-2.5 w-full"
      />
      {typeof level === 'number' && (
        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/5">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-[#8B5CF6] transition-all duration-100"
            style={{ width: `${Math.min(100, Math.round(level * 100))}%` }}
          />
        </div>
      )}
    </div>
  );
}
