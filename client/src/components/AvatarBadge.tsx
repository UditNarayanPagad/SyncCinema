import { AVATAR_OPTIONS } from '@shared/types';

interface AvatarBadgeProps {
  name: string;
  avatarId: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  speaking?: boolean;
  className?: string;
}

export function AvatarBadge({
  name,
  avatarId,
  size = 'md',
  speaking = false,
  className = '',
}: AvatarBadgeProps) {
  const option = AVATAR_OPTIONS.find((a) => a.id === avatarId) ?? AVATAR_OPTIONS[0];
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'SC';

  const dims: Record<NonNullable<AvatarBadgeProps['size']>, string> = {
    xs: 'h-6 w-6 text-[10px]',
    sm: 'h-8 w-8 text-xs',
    md: 'h-10 w-10 text-sm',
    lg: 'h-16 w-16 text-xl',
    xl: 'h-24 w-24 text-3xl',
  };

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${option.gradient} font-semibold text-white select-none transition-shadow ${dims[size]} ${
        speaking ? 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-[#18181B]' : ''
      } ${className}`}
      aria-label={name}
    >
      {initials}
    </div>
  );
}
