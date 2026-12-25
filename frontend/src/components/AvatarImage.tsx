import React from 'react';
import { GameIcon, type GameIconName } from './GameIcon';

interface AvatarImageProps {
  picId: string | null;
  name: string;
  className?: string;
  style?: React.CSSProperties;
}

export const AvatarImage = React.memo<AvatarImageProps>(({ picId, name, className = '', style }) => {
  const initials = (name || 'P')[0].toUpperCase();

  if (!picId || picId === 'none') {
    return (
      <span className={className} style={{ ...style, fontSize: 'inherit', fontWeight: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {initials}
      </span>
    );
  }

  if (picId === 'neon_matrix' || picId === 'cosmic_vortex' || picId === 'cyber_skull' || picId === 'retro_wave') {
    const iconMap: Record<string, GameIconName> = {
      neon_matrix: 'bot',
      cosmic_vortex: 'galaxy',
      cyber_skull: 'skull',
      retro_wave: 'palm'
    };
    return (
      <div className={`premium-avatar-crest premium-anim-${picId} ${className}`} style={style}>
        <GameIcon name={iconMap[picId]} size="1.15em" />
      </div>
    );
  }

  // Fallback for static PNG avatars
  return (
    <img
      src={`/avatars/${picId}.png`}
      alt={name}
      loading="lazy"
      decoding="async"
      className={className}
      style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%', display: 'block', ...style }}
    />
  );
});
