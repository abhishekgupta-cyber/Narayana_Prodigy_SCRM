import React, { useCallback, useEffect, useRef } from 'react';

/**
 * Spatial 3D mouse-tilt parallax hook (respects prefers-reduced-motion).
 * Sets --rx and --ry CSS custom properties on the target card element.
 */
export function useSpatialTilt<T extends HTMLElement = HTMLDivElement>(
  active: boolean = true,
  maxTiltDeg: number = 6
) {
  const cardRef = useRef<T | null>(null);

  useEffect(() => {
    if (!active && cardRef.current) {
      cardRef.current.style.setProperty('--rx', '6deg');
      cardRef.current.style.setProperty('--ry', '-5deg');
    }
  }, [active]);

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const el = cardRef.current;
      if (!el) return;
      if (
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        return;
      }
      const w = window.innerWidth || 1200;
      const h = window.innerHeight || 800;
      const ry = ((e.clientX / w - 0.5) * -(maxTiltDeg * 2)).toFixed(2);
      const rx = ((e.clientY / h - 0.5) * (maxTiltDeg * 1.6)).toFixed(2);
      el.style.setProperty('--ry', `${ry}deg`);
      el.style.setProperty('--rx', `${rx}deg`);
    },
    [maxTiltDeg]
  );

  const handleMouseLeave = useCallback(() => {
    const el = cardRef.current;
    if (!el) return;
    el.style.setProperty('--rx', '6deg');
    el.style.setProperty('--ry', '-5deg');
  }, []);

  return {
    cardRef,
    handleMouseMove,
    handleMouseLeave,
    onMouseMove: handleMouseMove,
    onMouseLeave: handleMouseLeave,
  };
}

interface SpatialModalProps {
  children: React.ReactNode;
  isOpen?: boolean;
  onClose?: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  maxWidthClass?: string;
  zIndexClass?: string;
  className?: string;
}

/**
 * Reusable Spatial UI floating 3D dark-glass modal backdrop + tilted card.
 */
export const SpatialModal: React.FC<SpatialModalProps> = ({
  children,
  isOpen = true,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-2xl',
  zIndexClass = 'z-50',
  className = '',
}) => {
  const { cardRef, handleMouseMove, handleMouseLeave } = useSpatialTilt<HTMLDivElement>(isOpen, 4.5);

  if (!isOpen) return null;

  const hasHeader = title !== undefined || subtitle !== undefined;

  return (
    <div
      className={`np-spatial-veil fixed inset-0 ${zIndexClass} flex items-center justify-center p-4`}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      <div
        ref={cardRef}
        onClick={(e) => e.stopPropagation()}
        className={`np-spatial-card w-full ${maxWidthClass} max-h-[90vh] flex flex-col overflow-hidden ${className}`}
      >
        {hasHeader ? (
          <>
            <div className="shrink-0 np-spatial-modal-header backdrop-blur-md px-4 sm:px-6 py-3.5 sm:py-4 flex items-start justify-between gap-3 sm:gap-4">
              <div className="min-w-0 flex-1">
                {subtitle ? (
                  <span className="np-spatial-pill font-mono mb-1.5 inline-block">
                    {subtitle}
                  </span>
                ) : null}
                {title ? (
                  <h2 className="np-spatial-modal-title text-base sm:text-lg font-extrabold leading-snug">
                    {title}
                  </h2>
                ) : null}
              </div>
              {onClose ? (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close modal"
                  className="np-spatial-modal-close shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold cursor-pointer transition-colors"
                >
                  ✕
                </button>
              ) : null}
            </div>
            <div className="p-4 sm:p-6 overflow-y-auto flex-1">{children}</div>
          </>
        ) : (
          children
        )}
      </div>
    </div>
  );
};
