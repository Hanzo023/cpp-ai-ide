import React, { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { CPP_STANDARDS, PSEUDOCODE_DIALECTS } from '@shared/languages';
import type {
  BuildMode,
  CapabilitiesResponse,
  CppStandard,
  PseudocodeDialectId,
  StorageMode,
} from '@shared/types';
import {
  getConfiguredBackendUrl,
  setConfiguredBackendUrl,
} from '@/services/apiClient';
import type { ThemeMode } from '@/types/workbench';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  fontSize: number;
  onSetFontSize: (size: number) => void;
  storageMode: StorageMode;
  diskAvailable: boolean;
  onSetStorageMode: (mode: StorageMode) => void;
  cppStandard: CppStandard;
  onSetCppStandard: (std: CppStandard) => void;
  buildMode: BuildMode;
  onSetBuildMode: (mode: BuildMode) => void;
  pseudocodeDialect: PseudocodeDialectId;
  onSetPseudocodeDialect: (dialect: PseudocodeDialectId) => void;
  capabilities: CapabilitiesResponse | null;
  onRefreshCapabilities?: () => void;
}

type SettingsTab = 'general' | 'compiler';

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  theme,
  onSetTheme,
  fontSize,
  onSetFontSize,
  storageMode,
  diskAvailable,
  onSetStorageMode,
  cppStandard,
  onSetCppStandard,
  buildMode,
  onSetBuildMode,
  pseudocodeDialect,
  onSetPseudocodeDialect,
  capabilities,
  onRefreshCapabilities,
}) => {
  const [tab, setTab] = useState<SettingsTab>('general');
  const [backendUrlInput, setBackendUrlInput] = useState(() => getConfiguredBackendUrl());
  const [backendSaved, setBackendSaved] = useState(false);
  const backendSavedTimerRef = useRef<number | null>(null);
  const cppCap = capabilities?.languages.find((l) => l.id === 'cpp');
  const gppLabel = cppCap?.available && cppCap.version ? `g++ ${cppCap.version}` : 'g++';

  useEffect(() => {
    return () => {
      if (backendSavedTimerRef.current !== null) {
        window.clearTimeout(backendSavedTimerRef.current);
        backendSavedTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setBackendUrlInput(getConfiguredBackendUrl());
    onRefreshCapabilities?.();
  }, [open]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Workbench Settings"
      data-testid="settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
    >
      <div
        className="absolute inset-0"
        style={{ backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 70%, transparent)' }}
        onClick={onClose}
      />

      <div className="relative z-10 flex max-h-[90dvh] w-full max-w-[min(560px,calc(100vw-16px))] flex-col overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-overlay">
        {/* Header */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4">
          <h2 className="text-sm font-semibold">Workbench Settings</h2>
          <button
            type="button"
            aria-label="Close settings"
            data-testid="settings-close-btn"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4">
          {(
            [
              { id: 'general', label: 'General' },
              { id: 'compiler', label: 'Compiler' },
            ] as Array<{ id: SettingsTab; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`settings-tab-${item.id}`}
              onClick={() => setTab(item.id)}
              className={`relative min-h-[44px] md:min-h-[40px] px-3 text-xs font-medium transition-colors ${
                tab === item.id
                  ? 'text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {item.label}
              {tab === item.id && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]" />
              )}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-[13px]">
          {tab === 'general' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">Color Theme</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Synced across UI surfaces and Monaco Editor
                  </div>
                </div>
                <div className="inline-flex rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
                  {(['dark', 'light'] as ThemeMode[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      data-testid={`settings-theme-${t}`}
                      onClick={() => onSetTheme(t)}
                      className={`min-h-[44px] md:min-h-0 rounded px-3 py-1 capitalize ${
                        theme === t
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">Editor Font Size</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Monaco monospace font size ({fontSize}px)
                  </div>
                </div>
                <select
                  aria-label="Editor font size"
                  value={fontSize}
                  onChange={(e) => onSetFontSize(Number(e.target.value))}
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                >
                  {[12, 13, 14, 15, 16, 18, 20].map((sz) => (
                    <option key={sz} value={sz}>
                      {sz}px
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">Workspace Storage</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {diskAvailable
                      ? 'Save directly to local workspace/ or isolate in browser IndexedDB'
                      : 'Local disk disabled; edits stay isolated in browser IndexedDB'}
                  </div>
                </div>
                <select
                  aria-label="Storage Mode"
                  disabled={!diskAvailable}
                  value={storageMode}
                  onChange={(e) => onSetStorageMode(e.target.value as StorageMode)}
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] disabled:opacity-50"
                >
                  <option value="disk">Local Disk (workspace/)</option>
                  <option value="indexeddb">Browser IndexedDB</option>
                </select>
              </div>

              <div className="space-y-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div>
                  <label
                    htmlFor="settings-backend-url-input"
                    className="block font-medium"
                  >
                    Backend Server URL Override
                  </label>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Optional — leave blank for same-origin or local proxy
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="settings-backend-url-input"
                    type="url"
                    value={backendUrlInput}
                    onChange={(e) => setBackendUrlInput(e.target.value)}
                    placeholder="https://your-docker-runner.example.com"
                    className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[16px] md:text-xs text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setConfiguredBackendUrl(backendUrlInput);
                      onRefreshCapabilities?.();
                      setBackendSaved(true);
                      if (backendSavedTimerRef.current !== null) {
                        window.clearTimeout(backendSavedTimerRef.current);
                      }
                      backendSavedTimerRef.current = window.setTimeout(() => {
                        backendSavedTimerRef.current = null;
                        setBackendSaved(false);
                      }, 1500);
                    }}
                    className="inline-flex min-h-[44px] md:min-h-0 shrink-0 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    {backendSaved && <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />}
                    <span>Save</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'compiler' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">Default C++ Standard</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Passed as -std=flag to {gppLabel}
                  </div>
                </div>
                <select
                  value={cppStandard}
                  onChange={(e) => onSetCppStandard(e.target.value as CppStandard)}
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                >
                  {CPP_STANDARDS.map((std) => (
                    <option key={std.id} value={std.id}>
                      {std.label} ({std.flag})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">C/C++ Build Scope</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Single compiles active entry; Multi links all workspace .cpp/.c units
                  </div>
                </div>
                <select
                  value={buildMode}
                  onChange={(e) => onSetBuildMode(e.target.value as BuildMode)}
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="single">Single Entry File</option>
                  <option value="multi">Multi-File Project</option>
                </select>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">Pseudocode Dialect</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Syntax rules &amp; stepper preset for .pseudo / .algo files
                  </div>
                </div>
                <select
                  value={pseudocodeDialect}
                  onChange={(e) =>
                    onSetPseudocodeDialect(e.target.value as PseudocodeDialectId)
                  }
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  {PSEUDOCODE_DIALECTS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
