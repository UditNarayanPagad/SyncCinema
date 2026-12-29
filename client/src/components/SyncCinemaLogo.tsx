import { Film } from 'lucide-react';

interface SyncCinemaLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showTagline?: boolean;
}

export function SyncCinemaLogo({ size = 'md', showTagline = false }: SyncCinemaLogoProps) {
  const iconBox =
    size === 'sm' ? 'h-8 w-8 rounded-lg' : size === 'lg' ? 'h-12 w-12 rounded-2xl' : 'h-9 w-9 rounded-xl';
  const iconSize = size === 'sm' ? 16 : size === 'lg' ? 24 : 18;
  const textSize = size === 'sm' ? 'text-base' : size === 'lg' ? 'text-2xl' : 'text-lg';

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div
        className={`${iconBox} relative flex items-center justify-center bg-gradient-to-br from-[#8B5CF6] to-[#EC4899] shadow-lg shadow-[#8B5CF6]/20`}
      >
        <Film size={iconSize} className="text-white" strokeWidth={2.2} />
      </div>
      <div className="flex flex-col leading-none">
        <span className={`${textSize} font-bold tracking-tight text-white`}>
          Sync<span className="text-[#8B5CF6]">Cinema</span>
        </span>
        {showTagline && (
          <span className="mt-0.5 text-[11px] font-medium tracking-wide text-zinc-400">
            LIVE WATCH PARTY
          </span>
        )}
      </div>
    </div>
  );
}
