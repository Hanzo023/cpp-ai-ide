import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Check, Moon, Sun, Volume2 } from 'lucide-react';
import type { StorageMode } from '@shared/types';
import { getConfiguredBackendUrl, setConfiguredBackendUrl } from '@/services/apiClient';
import { playUiSound } from '@/services/uiAudio';
import type { AISettings, ThemeMode } from '@/types/workbench';
import {
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
  SettingsSwitchRow,
} from './SettingsPrimitives';

export interface GeneralTabProps {
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  fontSize: number;
  onSetFontSize: (size: number) => void;
  storageMode: StorageMode;
  diskAvailable: boolean;
  onSetStorageMode: (mode: StorageMode) => void;
  aiSettings: AISettings;
  onUpdateAiSettings: (partial: Partial<AISettings>) => void;
  onRefreshCapabilities?: () => void;
  solidMode: boolean;
  onSetSolidMode?: (enabled: boolean) => void;
  reducedMotion: boolean;
  onSetReducedMotion?: (enabled: boolean) => void;
  audioEnabled: boolean;
  onSetAudioEnabled?: (enabled: boolean) => void;
  onPreviewLogin?: () => void;
}

export const GeneralTab: React.FC<GeneralTabProps> = ({
  theme,
  onSetTheme,
  fontSize,
  onSetFontSize,
  storageMode,
  diskAvailable,
  onSetStorageMode,
  aiSettings,
  onUpdateAiSettings,
  onRefreshCapabilities,
  solidMode,
  onSetSolidMode,
  reducedMotion,
  onSetReducedMotion,
  audioEnabled,
  onSetAudioEnabled,
  onPreviewLogin,
}) => {
  const [backendUrlInput, setBackendUrlInput] = useState(() => getConfiguredBackendUrl());
  const [backendSaved, setBackendSaved] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setBackendUrlInput(getConfiguredBackendUrl());
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleSaveBackendUrl = () => {
    setConfiguredBackendUrl(backendUrlInput);
    onUpdateAiSettings({ backendUrl: backendUrlInput });
    onRefreshCapabilities?.();
    setBackendSaved(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setBackendSaved(false);
    }, 1500);
  };

  return (
    <div className="space-y-5">
      <SettingsSection title="Appearance & Editor">
        <SettingsRow
          label="Color Theme"
          description="Synced across workbench chrome and Monaco Editor"
          control={
            <SettingsSegmented<ThemeMode>
              value={theme}
              onChange={onSetTheme}
              options={[
                {
                  id: 'dark',
                  label: 'Dark',
                  icon: <Moon className="h-3.5 w-3.5" />,
                  testId: 'settings-theme-dark',
                },
                {
                  id: 'light',
                  label: 'Light',
                  icon: <Sun className="h-3.5 w-3.5" />,
                  testId: 'settings-theme-light',
                },
              ]}
            />
          }
        />

        <SettingsRow
          label="Editor Font Size"
          description={`Monaco monospace font size (${fontSize}px)`}
          control={
            <select
              aria-label="Editor font size"
              value={fontSize}
              onChange={(e) => onSetFontSize(Number(e.target.value))}
              className="min-h-[44px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] md:min-h-[32px]"
            >
              {[12, 13, 14, 15, 16, 18, 20].map((sz) => (
                <option key={sz} value={sz}>
                  {sz}px
                </option>
              ))}
            </select>
          }
        />

        <SettingsRow
          label="Workspace Storage"
          description={
            diskAvailable
              ? 'Save directly to local workspace/ or isolate in browser IndexedDB'
              : 'Local disk disabled; edits stay isolated in browser IndexedDB'
          }
          control={
            <select
              aria-label="Storage Mode"
              disabled={!diskAvailable}
              value={storageMode}
              onChange={(e) => onSetStorageMode(e.target.value as StorageMode)}
              className="min-h-[44px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] disabled:opacity-50 md:min-h-[32px]"
            >
              <option value="disk">Local Disk (workspace/)</option>
              <option value="indexeddb">Browser IndexedDB</option>
            </select>
          }
        />
      </SettingsSection>

      <SettingsSection title="Performance & Feedback">
        <SettingsSwitchRow
          label="Solid / Performance Mode"
          description="Swaps translucent glass blur for opaque slate surfaces"
          checked={solidMode}
          testId="settings-solid-mode-toggle"
          onToggle={() => onSetSolidMode?.(!solidMode)}
        />
        <SettingsSwitchRow
          label="Reduced Motion"
          description="Disables slide, aurora, and shimmer transitions"
          checked={reducedMotion}
          testId="settings-reduced-motion-toggle"
          onToggle={() => onSetReducedMotion?.(!reducedMotion)}
        />
        <SettingsSwitchRow
          label="UI Audio Cues"
          description="Subtle Web Audio tones for run, pass, error, and panel transitions"
          checked={audioEnabled}
          testId="settings-audio-toggle"
          onToggle={() => onSetAudioEnabled?.(!audioEnabled)}
          trailing={
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="settings-preview-chime-btn"
                onClick={() => playUiSound('pass', true)}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[28px]"
              >
                <Volume2 className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                <span>Preview Chime</span>
              </button>
              {onPreviewLogin && (
                <button
                  type="button"
                  data-testid="preview-login-btn"
                  onClick={onPreviewLogin}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[28px]"
                >
                  <span>Preview Login</span>
                </button>
              )}
            </div>
          }
        />
        <SettingsSwitchRow
          label="AI Background Watchdog"
          description="Non-blocking logic and runtime trap hints after editing pauses"
          checked={aiSettings.watchdogEnabled}
          testId="settings-watchdog-toggle"
          onToggle={() => onUpdateAiSettings({ watchdogEnabled: !aiSettings.watchdogEnabled })}
        />
      </SettingsSection>

      <SettingsSection
        title="Remote Runner Connection"
        description="Optional HTTPS runner URL for standalone mobile APK or remote C/C++ compilation."
      >
        <div className="space-y-2 p-4">
          <label
            htmlFor="settings-backend-url-input"
            className="block text-xs font-medium text-[var(--text-primary)]"
          >
            Backend Server URL Override
          </label>
          <div className="flex items-center gap-2">
            <input
              id="settings-backend-url-input"
              type="url"
              value={backendUrlInput}
              onChange={(e) => setBackendUrlInput(e.target.value)}
              placeholder="https://your-docker-runner.example.com"
              className="min-h-[44px] min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[16px] text-[var(--text-primary)] md:min-h-[34px] md:text-xs"
            />
            <button
              type="button"
              onClick={handleSaveBackendUrl}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[34px]"
            >
              {backendSaved && <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />}
              <span>Save</span>
            </button>
          </div>
        </div>
      </SettingsSection>
    </div>
  );
};
