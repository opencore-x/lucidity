import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { AuroraVariant } from './workspaceStatus';
import { observeVisibility } from './visibility';
import { useAuroraPreferences } from './AuroraPreferences';
import './chatAurora.css';

// Match mobile's glowVariants.tsx palettes, sway periods and column proportions.
const presets = {
  work: { colors: ['#34C77B', '#2BC8C8', '#7A6BF0'], sway: [4, 5.5, 4.8], duration: [5000, 6200, 5600], breath: 1 },
  archive: { colors: ['#FF6B57', '#E63A46', '#B51F3A'], sway: [2.5, 3, 2.5], duration: [3600, 4400, 4000], breath: .94 },
  create: { colors: ['#FFD66B', '#F5B83D', '#D99524'], sway: [3.5, 4.5, 4], duration: [4200, 5200, 4600], breath: .94 },
} as const;

export function ChatAurora({ variant, active }: { variant: AuroraVariant | null; active: boolean }) {
  const { preferences } = useAuroraPreferences();
  const root = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<AuroraVariant | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!active || (variant && !preferences[variant])) { setShown(null); return; }
    if (variant) { setShown(variant); return; }
    const timer = setTimeout(() => setShown(null), 900);
    return () => clearTimeout(timer);
  }, [variant, active, preferences]);
  useEffect(() => root.current ? observeVisibility(root.current, setVisible) : undefined, [active]);
  if (!active) return null;
  const preset = shown && preferences[shown] && presets[shown];
  return <div ref={root} className="chat-aurora" aria-hidden="true" data-variant={preset ? shown : undefined}
    data-active={!!variant && preferences[variant]} data-paused={!visible}>
    {preset && [0, 1, 2].map(index => {
      const width = [60.5, 44, 60.5][index];
      return <div key={`${shown}-${index}`} className="aurora-curtain" style={{
        width: `${width}%`, left: `${[22, 50, 78][index] - width / 2}%`,
        '--aurora-color': preset.colors[index], '--aurora-sway': `${preset.sway[index] / width * 100}%`,
        '--aurora-tilt': `${[6, 8, 7][index]}deg`, '--aurora-breath': preset.breath,
        animationDuration: `${preset.duration[index]}ms`,
      } as CSSProperties} />;
    })}
  </div>;
}
