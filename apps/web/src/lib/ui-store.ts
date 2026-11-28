import type { ThemeMode, ViewMode } from '@navimark/shared';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ActiveCanvasTheme =
  | 'dark'
  | 'light'
  | 'mist'
  | 'nord'
  | 'forest'
  | 'sand'
  | 'espresso'
  | 'ocean'
  | 'porcelain'
  | 'sage'
  | 'sky'
  | 'blossom';

interface UiPreferencesState {
  theme: ActiveCanvasTheme;
  themeManuallySet: boolean;
  viewMode: ViewMode;
  activeRoute: 'lan' | 'wan';
  probeLatencyMs: number | null;
  showSwitchboard: boolean;
  privacyPreviewMode: boolean;
  commandPaletteOpen: boolean;
  setTheme: (theme: ActiveCanvasTheme) => void;
  applySiteDefaultTheme: (defaultTheme: ThemeMode) => void;
  setViewMode: (mode: ViewMode) => void;
  setActiveRoute: (route: 'lan' | 'wan', latencyMs?: number | null) => void;
  toggleSwitchboard: () => void;
  togglePrivacyPreview: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
}

export const useUiStore = create<UiPreferencesState>()(
  persist(
    (set) => ({
      theme: 'dark',
      themeManuallySet: false,
      viewMode: 'card',
      activeRoute: 'wan',
      probeLatencyMs: null,
      showSwitchboard: true,
      privacyPreviewMode: false,
      commandPaletteOpen: false,
      setTheme: (theme) => set({ theme, themeManuallySet: true }),
      applySiteDefaultTheme: (defaultTheme) =>
        set((state) => {
          if (state.themeManuallySet) return state;
          const resolved: ActiveCanvasTheme =
            defaultTheme === 'system'
              ? window.matchMedia?.('(prefers-color-scheme: light)').matches
                ? 'light'
                : 'dark'
              : defaultTheme;
          return { theme: resolved };
        }),
      setViewMode: (viewMode) => set({ viewMode }),
      setActiveRoute: (activeRoute, latencyMs = null) =>
        set({ activeRoute, probeLatencyMs: latencyMs }),
      toggleSwitchboard: () => set((state) => ({ showSwitchboard: !state.showSwitchboard })),
      togglePrivacyPreview: () =>
        set((state) => ({ privacyPreviewMode: !state.privacyPreviewMode })),
      setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
    }),
    {
      name: 'navimark_ui_prefs_v1',
      partialize: (s) => ({
        theme: s.theme,
        themeManuallySet: s.themeManuallySet,
        viewMode: s.viewMode,
        activeRoute: s.activeRoute,
        showSwitchboard: s.showSwitchboard,
      }),
    },
  ),
);
