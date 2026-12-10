import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'narayana_crm_theme_mode_v1';
const THEME_EVENT_NAME = 'narayana-crm-theme-change';

export function isValidThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function getSystemPreferredTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function getStoredThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemeMode(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return 'system';
}

export function resolveThemeMode(mode: ThemeMode): ResolvedTheme {
  return mode === 'system' ? getSystemPreferredTheme() : mode;
}

export function applyThemeMode(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveThemeMode(mode);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.dataset.themeMode = mode;
    root.classList.toggle('dark', resolved === 'dark');
    root.style.colorScheme = resolved;
  }
  return resolved;
}

export function setThemeMode(mode: ThemeMode): ResolvedTheme {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage access errors
    }
  }
  const resolved = applyThemeMode(mode);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(THEME_EVENT_NAME, { detail: { mode, resolvedTheme: resolved } })
    );
  }
  return resolved;
}

export function useThemeMode(): {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setMode: (nextMode: ThemeMode) => void;
} {
  const [mode, setModeState] = useState<ThemeMode>(() => getStoredThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveThemeMode(getStoredThemeMode())
  );

  const syncFromCurrent = useCallback((nextMode: ThemeMode) => {
    const nextResolved = applyThemeMode(nextMode);
    setModeState(nextMode);
    setResolvedTheme(nextResolved);
  }, []);

  useEffect(() => {
    syncFromCurrent(getStoredThemeMode());

    const mediaQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;

    const handleSystemChange = () => {
      const currentMode = getStoredThemeMode();
      if (currentMode === 'system') {
        syncFromCurrent('system');
      }
    };

    const handleCustomEvent = (event: Event) => {
      const custom = event as CustomEvent<{ mode?: ThemeMode }>;
      const next = isValidThemeMode(custom.detail?.mode)
        ? custom.detail.mode
        : getStoredThemeMode();
      syncFromCurrent(next);
    };

    const handleStorageEvent = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) {
        syncFromCurrent(getStoredThemeMode());
      }
    };

    if (mediaQuery) {
      if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', handleSystemChange);
      } else if (typeof mediaQuery.addListener === 'function') {
        mediaQuery.addListener(handleSystemChange);
      }
    }
    window.addEventListener(THEME_EVENT_NAME, handleCustomEvent);
    window.addEventListener('storage', handleStorageEvent);

    return () => {
      if (mediaQuery) {
        if (typeof mediaQuery.removeEventListener === 'function') {
          mediaQuery.removeEventListener('change', handleSystemChange);
        } else if (typeof mediaQuery.removeListener === 'function') {
          mediaQuery.removeListener(handleSystemChange);
        }
      }
      window.removeEventListener(THEME_EVENT_NAME, handleCustomEvent);
      window.removeEventListener('storage', handleStorageEvent);
    };
  }, [syncFromCurrent]);

  const setMode = useCallback((nextMode: ThemeMode) => {
    const nextResolved = setThemeMode(nextMode);
    setModeState(nextMode);
    setResolvedTheme(nextResolved);
  }, []);

  return { mode, resolvedTheme, setMode };
}
