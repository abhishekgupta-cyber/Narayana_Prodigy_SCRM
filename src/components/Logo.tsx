import React from 'react';
import { LOGO_DATA_URI, LOGO_SRC } from '../assets/logoData';

export interface LogoProps {
  variant?: 'full' | 'compact';
  height?: number | string;
  mobileHeight?: number | string;
  surface?: 'dark' | 'light';
  className?: string;
}

function toCssLength(value: number | string | undefined, fallback: string): string {
  if (value === undefined || value === null || value === '') return fallback;
  return typeof value === 'number' ? `${value}px` : value;
}

export const Logo: React.FC<LogoProps> = ({
  variant = 'full',
  height = 40,
  mobileHeight,
  surface = 'dark',
  className = '',
}) => {
  const desktopH = toCssLength(height, variant === 'compact' ? '32px' : '40px');
  const mobileH = toCssLength(
    mobileHeight,
    typeof height === 'number' && height > 32 ? `${Math.max(28, Math.round(height * 0.78))}px` : desktopH
  );

  const imgEl = (
    <img
      src={LOGO_SRC}
      alt="Narayana Prodigy"
      onError={(e) => {
        if (e.currentTarget.src !== LOGO_DATA_URI) {
          e.currentTarget.src = LOGO_DATA_URI;
        }
      }}
      style={
        {
          '--np-logo-h': desktopH,
          '--np-logo-mh': mobileH,
        } as React.CSSProperties
      }
      className={`np-logo-img w-auto max-w-full object-contain block select-none shrink-0 ${
        surface === 'light' ? className : ''
      }`}
    />
  );

  if (surface === 'light') {
    return imgEl;
  }

  return (
    <span
      className={`np-logo-plate inline-flex items-center justify-center shrink-0 ${
        variant === 'compact' ? 'np-logo-plate-compact' : ''
      } ${className}`}
    >
      {imgEl}
    </span>
  );
};
