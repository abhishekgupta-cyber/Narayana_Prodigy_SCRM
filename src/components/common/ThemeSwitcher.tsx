import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { ThemeMode, useThemeMode } from '../../services/theme';

interface ThemeSwitcherProps {
  compact?: boolean;
  className?: string;
}

const THEME_OPTIONS: { id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'System', icon: Monitor },
];

export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({
  compact = false,
  className = '',
}) => {
  const { mode, setMode } = useThemeMode();

  return (
    <div
      role="group"
      aria-label="Theme mode selector"
      className={`np-theme-switcher inline-flex items-center gap-0.5 p-1 rounded-xl ${className}`}
    >
      {THEME_OPTIONS.map((opt) => {
        const Icon = opt.icon;
        const isActive = mode === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => setMode(opt.id)}
            aria-pressed={isActive}
            title={`Theme: ${opt.label}`}
            className={`np-theme-option inline-flex items-center gap-1 rounded-lg font-bold transition-all cursor-pointer ${
              compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]'
            } ${isActive ? 'np-theme-option-active' : ''}`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
};
