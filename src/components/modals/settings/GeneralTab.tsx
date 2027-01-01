import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Moon, Sun, Volume2 } from 'lucide-react';
import type { StorageMode } from '@shared/types';
import {
  getConfiguredBackendUrl,
  setConfiguredBackendUrl,
  validateBackendUrl,
} from '@/services/apiClient';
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
  const [backendError, setBackendError] = useState<string | null>(null);
  const [fontMenuOpen, setFontMenuOpen] = useState(false);
  const [fontMenuPos, setFontMenuPos] = useState<{ top: number; right: number } | null>(null);
  const fontTriggerRef = useRef<HTMLButtonElement>(null);
  const fontMenuRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setBackendUrlInput(getConfiguredBackendUrl());
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!fontMenuOpen) return;
    const updatePosition = () => {
      const rect = fontTriggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      setFontMenuPos({
        top: rect.bottom + 6,
        right: window.innerWidth - rect.right,
      });
    };
    updatePosition();
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        fontMenuRef.current &&
        !fontMenuRef.current.contains(target) &&
        fontTriggerRef.current &&
        !fontTriggerRef.current.contains(target)
      ) {
        setFontMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFontMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [fontMenuOpen]);

  const handleSaveBackendUrl = () => {
    const validation = validateBackendUrl(backendUrlInput);
    if (!validation.valid) {
      setBackendSaved(false);
      setBackendError(
        validation.error ??
          'Invalid backend URL. Use https:// or loopback http://localhost / http://127.0.0.1.'
      );
      return;
    }

    setBackendError(null);
    setConfiguredBackendUrl(validation.normalized);
    setBackendUrlInput(validation.normalized);
    onUpdateAiSettings({ backendUrl: validation.normalized });
    onRefreshCapabilities?.();
    setBackendSaved(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setBackendSaved(false);
    }, 1500);
  };

  return (
    <div className="space-y-6">
      <SettingsSection title="Appearance & Editor">
        <SettingsRow
          label="Color Theme"
          description="Applies to workbench chrome and Monaco Editor"
          control={
            <button
              type="button"
              role="switch"
              aria-checked={theme === 'dark'}
              data-testid="settings-theme-toggle"
              title={`Switch to ${theme === 'dark' ? 'Daylight Light' : 'Obsidian Dark'} Theme`}
              aria-label="Toggle color theme"
              onClick={() => onSetTheme(theme === 'dark' ? 'light' : 'dark')}
              className="vesper-theme-toggle"
            >
              <Sun
                className="vesper-theme-toggle-glyph vesper-theme-toggle-glyph-sun h-3 w-3"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <Moon
                className="vesper-theme-toggle-glyph vesper-theme-toggle-glyph-moon h-3 w-3"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span className="vesper-theme-toggle-thumb" aria-hidden="true">
                {theme === 'dark' ? (
                  <Moon className="h-2.5 w-2.5" strokeWidth={1.9} />
                ) : (
                  <Sun className="h-2.5 w-2.5" strokeWidth={1.9} />
                )}
              </span>
            </button>
          }
        />

        <SettingsRow
          label="Editor Font Size"
          description={`Monospace code font (${fontSize}px)`}
          control={
            <div className="relative">
              <button
                ref={fontTriggerRef}
                type="button"
                aria-label="Editor font size"
                aria-haspopup="listbox"
                aria-expanded={fontMenuOpen}
                data-testid="settings-font-size-trigger"
                onClick={() => setFontMenuOpen((prev) => !prev)}
                className="inline-flex min-h-[44px] min-w-[88px] items-center justify-between gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-sans text-[13px] font-medium tabular-nums text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:min-h-[34px]"
              >
                <span>{fontSize}px</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[var(--text-muted)] transition-transform duration-150 ${
                    fontMenuOpen ? 'rotate-180' : ''
                  }`}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>

              {fontMenuOpen &&
                fontMenuPos &&
                typeof document !== 'undefined' &&
                createPortal(
                  <div
                    ref={fontMenuRef}
                    role="listbox"
                    aria-label="Editor font size options"
                    data-testid="settings-font-size-menu"
                    style={{
                      position: 'fixed',
                      top: fontMenuPos.top,
                      right: fontMenuPos.right,
                      zIndex: 9999,
                    }}
                    className="v3-glass-popover v3-panel-enter min-w-[104px] overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 shadow-xl"
                  >
                    {[12, 13, 14, 15, 16, 18, 20, 22].map((sz) => {
                      const selected = sz === fontSize;
                      return (
                        <button
                          key={sz}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onClick={() => {
                            onSetFontSize(sz);
                            setFontMenuOpen(false);
                          }}
                          className={`flex min-h-[36px] w-full items-center justify-between gap-2 rounded-[5px] px-2.5 py-1 font-sans text-[13px] tabular-nums transition-colors md:min-h-[30px] ${
                            selected
                              ? 'bg-[var(--accent-subtle)] font-medium text-[var(--accent)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <span>{sz}px</span>
                          {selected && (
                            <Check
                              className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                              strokeWidth={2}
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>,
                  document.body
                )}
            </div>
          }
        />

        <SettingsRow
          label="Workspace Storage"
          description={
            diskAvailable
              ? 'Save to local workspace/ or isolate in browser IndexedDB'
              : 'Local disk disabled; edits stay isolated in browser IndexedDB'
          }
          control={
            <SettingsSegmented<StorageMode>
              ariaLabel="Workspace storage"
              value={storageMode}
              disabled={!diskAvailable}
              onChange={onSetStorageMode}
              options={[
                { id: 'disk', label: 'Local Disk' },
                { id: 'indexeddb', label: 'IndexedDB' },
              ]}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title="Performance & Feedback">
        <SettingsSwitchRow
          label="Solid / Performance Mode"
          description="Disable translucent blur for opaque slate surfaces"
          checked={solidMode}
          testId="settings-solid-mode-toggle"
          onToggle={() => onSetSolidMode?.(!solidMode)}
        />
        <SettingsSwitchRow
          label="Reduced Motion"
          description="Disable panel, shimmer, and slide transitions"
          checked={reducedMotion}
          testId="settings-reduced-motion-toggle"
          onToggle={() => onSetReducedMotion?.(!reducedMotion)}
        />
        <SettingsSwitchRow
          label="UI Audio Cues"
          description="Subtle Web Audio tones for run, pass, and error"
          checked={audioEnabled}
          testId="settings-audio-toggle"
          onToggle={() => onSetAudioEnabled?.(!audioEnabled)}
          trailing={
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="settings-preview-chime-btn"
                onClick={() => playUiSound('pass', true)}
                className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors duration-150 md:min-h-[28px]"
              >
                <Volume2 className="h-3 w-3 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <span>Chime</span>
              </button>
              {onPreviewLogin && (
                <button
                  type="button"
                  data-testid="preview-login-btn"
                  onClick={onPreviewLogin}
                  className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors duration-150 md:min-h-[28px]"
                >
                  <span>Preview Login</span>
                </button>
              )}
            </div>
          }
        />
        <SettingsSwitchRow
          label="AI Background Watchdog"
          description="Non-blocking logic hints after editing pauses"
          checked={aiSettings.watchdogEnabled}
          testId="settings-watchdog-toggle"
          onToggle={() => onUpdateAiSettings({ watchdogEnabled: !aiSettings.watchdogEnabled })}
        />
      </SettingsSection>

      <SettingsSection title="Remote Runner">
        <div className="space-y-2.5 py-3.5">
          <label
            htmlFor="settings-backend-url-input"
            className="block text-[13.5px] font-medium text-[var(--text-primary)]"
          >
            Backend Server URL Override
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              id="settings-backend-url-input"
              type="url"
              value={backendUrlInput}
              onChange={(e) => {
                setBackendUrlInput(e.target.value);
                if (backendError) setBackendError(null);
              }}
              placeholder="https://your-docker-runner.example.com"
              className="v3-glass-field min-h-[44px] min-w-0 flex-1 rounded-[6px] px-3 py-1.5 font-mono text-[16px] placeholder:text-[var(--text-muted)] transition-colors duration-150 md:min-h-[34px] md:text-xs"
            />
            <button
              type="button"
              onClick={handleSaveBackendUrl}
              className="v3-glass-btn inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[6px] px-3.5 py-1.5 text-xs font-medium transition-colors duration-150 md:min-h-[34px]"
            >
              {backendSaved && <Check className="h-3.5 w-3.5 text-[var(--status-success)]" strokeWidth={1.75} />}
              <span>Save</span>
            </button>
          </div>
          {backendError && (
            <div
              role="alert"
              data-testid="settings-backend-url-error"
              className="rounded-[6px] border border-[color-mix(in_srgb,var(--status-error)_45%,var(--border-subtle))] px-3 py-2 text-xs text-[var(--status-error)]"
              style={{ backgroundColor: 'color-mix(in srgb, var(--status-error) 10%, transparent)' }}
            >
              {backendError}
            </div>
          )}
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            Only <code className="font-mono">https://</code> or loopback{' '}
            <code className="font-mono">http://localhost</code> /{' '}
            <code className="font-mono">http://127.0.0.1</code> URLs are accepted. Account security
            and announcement traffic always stays pinned to the trusted app origin.
          </p>
        </div>
      </SettingsSection>
    </div>
  );
};
