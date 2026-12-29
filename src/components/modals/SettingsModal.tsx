import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  KeyRound,
  LogIn,
  Newspaper,
  SlidersHorizontal,
  Terminal,
  User,
  X,
} from 'lucide-react';
import type {
  AdminUnlockStatusResponse,
  BuildMode,
  CapabilitiesResponse,
  CppStandard,
  PseudocodeDialectId,
  StorageMode,
  WorkspaceFile,
} from '@shared/types';
import type { UseCloudSyncResult } from '@/hooks/useCloudSync';
import type { UseDeviceSecurityResult } from '@/hooks/useDeviceSecurity';
import type { AuthUser } from '@/services/authService';
import type { AISettings, AdminKeyLockState, ThemeMode } from '@/types/workbench';
import { AccountTab } from './settings/AccountTab';
import { AiVaultTab } from './settings/AiVaultTab';
import { CompilerTab } from './settings/CompilerTab';
import { GeneralTab } from './settings/GeneralTab';
import { NewsTab } from './settings/NewsTab';
import { SyncDevicesTab } from './settings/SyncDevicesTab';

export type SettingsTab = 'account' | 'general' | 'compiler' | 'ai' | 'sync' | 'news';

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: SettingsTab;
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  fontSize: number;
  onSetFontSize: (size: number) => void;
  storageMode: StorageMode;
  diskAvailable: boolean;
  onSetStorageMode: (mode: StorageMode) => void;
  aiSettings: AISettings;
  onUpdateAiSettings: (partial: Partial<AISettings>) => void;
  cppStandard: CppStandard;
  onSetCppStandard: (std: CppStandard) => void;
  buildMode: BuildMode;
  onSetBuildMode: (mode: BuildMode) => void;
  pseudocodeDialect: PseudocodeDialectId;
  onSetPseudocodeDialect: (dialect: PseudocodeDialectId) => void;
  capabilities: CapabilitiesResponse | null;
  onRefreshCapabilities?: () => void;
  adminKeyLock?: AdminKeyLockState | null;
  onUnlockAdminKey?: (password: string) => Promise<AdminUnlockStatusResponse>;
  onLockAdminKey?: () => Promise<AdminUnlockStatusResponse>;
  cloudSync?: UseCloudSyncResult;
  authUserEmail?: string | null;
  localFiles?: WorkspaceFile[];
  hasUnreadUpdates?: boolean;
  onMarkUpdatesSeen?: () => void;
  onOpenWhatsNew?: () => void;
  solidMode?: boolean;
  onSetSolidMode?: (enabled: boolean) => void;
  reducedMotion?: boolean;
  onSetReducedMotion?: (enabled: boolean) => void;
  audioEnabled?: boolean;
  onSetAudioEnabled?: (enabled: boolean) => void;
  deepCheck?: boolean;
  onSetDeepCheck?: (enabled: boolean) => void;
  strictMode?: boolean;
  onSetStrictMode?: (enabled: boolean) => void;
  onPreviewLogin?: () => void;
  authUser?: AuthUser | null;
  authConfigured?: boolean;
  onOpenAuth?: () => void;
  onSignOut?: () => void;
  onUpdateDisplayName?: (displayName: string) => Promise<boolean>;
  onResetPassword?: (email: string) => Promise<boolean>;
  deviceSecurity?: UseDeviceSecurityResult;
}

interface NavItemConfig {
  id: SettingsTab;
  label: string;
  title: string;
  subtitle: string;
  icon: React.FC<{ className?: string; strokeWidth?: number }>;
}

interface NavGroupConfig {
  heading: string;
  items: NavItemConfig[];
}

const NAV_GROUPS: NavGroupConfig[] = [
  {
    heading: 'Account & Cloud',
    items: [
      {
        id: 'account',
        label: 'Account',
        title: 'Account & Security',
        subtitle: 'Profile identity, Gmail login alerts, and remote device sign-out.',
        icon: User,
      },
      {
        id: 'sync',
        label: 'Sync & Devices',
        title: 'Sync & Devices',
        subtitle: 'Two-way cloud sync, directional file transfer, and pre-merge snapshots.',
        icon: Cloud,
      },
    ],
  },
  {
    heading: 'Workbench',
    items: [
      {
        id: 'general',
        label: 'General',
        title: 'General Preferences',
        subtitle: 'Theme, editor typography, workspace storage, and remote runner URL.',
        icon: SlidersHorizontal,
      },
      {
        id: 'ai',
        label: 'AI & Vault',
        title: 'AI & Encrypted Vault',
        subtitle: 'Model defaults, server .env key source, and non-extractable AES-256-GCM vault.',
        icon: KeyRound,
      },
      {
        id: 'compiler',
        label: 'Compiler & Checkers',
        title: 'Compiler & Checkers',
        subtitle: 'C++ standard, build scope, pseudocode dialect, and polyglot diagnostics.',
        icon: Terminal,
      },
      {
        id: 'news',
        label: 'News & Updates',
        title: 'News & Updates',
        subtitle: 'Release history, feature milestones, and security improvements.',
        icon: Newspaper,
      },
    ],
  },
];

const NAV_ITEMS_BY_ID: Record<SettingsTab, NavItemConfig> = NAV_GROUPS.flatMap(
  (g) => g.items
).reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<SettingsTab, NavItemConfig>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  initialTab,
  theme,
  onSetTheme,
  fontSize,
  onSetFontSize,
  storageMode,
  diskAvailable,
  onSetStorageMode,
  aiSettings,
  onUpdateAiSettings,
  cppStandard,
  onSetCppStandard,
  buildMode,
  onSetBuildMode,
  pseudocodeDialect,
  onSetPseudocodeDialect,
  capabilities,
  onRefreshCapabilities,
  adminKeyLock,
  onUnlockAdminKey,
  onLockAdminKey,
  cloudSync,
  authUserEmail,
  localFiles = [],
  hasUnreadUpdates = false,
  onMarkUpdatesSeen,
  onOpenWhatsNew,
  solidMode = false,
  onSetSolidMode,
  reducedMotion = false,
  onSetReducedMotion,
  audioEnabled = true,
  onSetAudioEnabled,
  deepCheck = true,
  onSetDeepCheck,
  strictMode = false,
  onSetStrictMode,
  onPreviewLogin,
  authUser = null,
  authConfigured = false,
  onOpenAuth,
  onSignOut,
  onUpdateDisplayName,
  onResetPassword,
  deviceSecurity,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? 'general');
  const onMarkUpdatesSeenRef = useRef(onMarkUpdatesSeen);
  onMarkUpdatesSeenRef.current = onMarkUpdatesSeen;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Sync active tab whenever modal opens with a requested initialTab
  useEffect(() => {
    if (open && initialTab) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  // Refresh server capabilities when modal opens
  useEffect(() => {
    if (open) {
      onRefreshCapabilities?.();
    }
  }, [open, onRefreshCapabilities]);

  // Mark updates as seen whenever News & Updates tab is viewed while modal is open
  useEffect(() => {
    if (open && tab === 'news') {
      onMarkUpdatesSeenRef.current?.();
    }
  }, [open, tab]);

  // Close on Escape key
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open]);

  if (!open) return null;

  const activeNav = NAV_ITEMS_BY_ID[tab] ?? NAV_ITEMS_BY_ID.general;
  const pendingAlertCount = deviceSecurity?.pendingAlerts.length ?? 0;
  const resolvedEmail = authUserEmail ?? authUser?.email ?? null;
  const userInitials = (authUser?.displayName || resolvedEmail || 'U')
    .trim()
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Workbench Settings"
      data-testid="settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close settings"
        tabIndex={-1}
        className="absolute inset-0 cursor-default border-0 bg-[var(--bg-canvas)]/70 p-0 backdrop-blur-[4px] [html.solid-mode_&]:backdrop-blur-none"
        onClick={onClose}
      />

      {/* Split-Pane Modal Frame */}
      <div className="relative z-10 flex h-[min(640px,90dvh)] w-full max-w-[min(860px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-overlay md:flex-row">
        {/* Single Close Button (aligned in top bar on mobile, sticky pane header on desktop) */}
        <button
          type="button"
          aria-label="Close settings"
          data-testid="settings-close-btn"
          onClick={onClose}
          className="absolute right-1.5 top-0.5 z-20 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-transparent text-[var(--text-secondary)] transition-colors hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:right-3 md:top-3 md:h-8 md:min-h-0 md:w-8 md:min-w-0"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>

        {/* Left Navigation Rail (Desktop >=768px) / Compact Header + Scrollable Pill Bar (Mobile <768px) */}
        <aside className="flex min-w-0 shrink-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 md:w-52 md:border-b-0 md:border-r">
          <div className="flex h-12 shrink-0 items-center border-b border-[var(--border-subtle)] px-3.5 pr-12 md:h-[60px] md:px-4 md:pr-4">
            <h2 className="truncate text-sm font-semibold tracking-tight text-[var(--text-primary)]">
              Workbench Settings
            </h2>
          </div>

          <nav
            aria-label="Settings sections"
            className="no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto px-2 py-1.5 md:min-h-0 md:flex-1 md:flex-col md:items-stretch md:gap-4 md:overflow-y-auto md:overflow-x-hidden md:px-2.5 md:py-3"
          >
            {NAV_GROUPS.map((group) => (
              <div key={group.heading} className="contents md:block md:space-y-1">
                <div className="hidden px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)] md:block">
                  {group.heading}
                </div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  const showNewsDot = item.id === 'news' && hasUnreadUpdates && !active;
                  const showAlertDot = item.id === 'account' && pendingAlertCount > 0;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`settings-tab-${item.id}`}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setTab(item.id)}
                      className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-colors md:min-h-[34px] md:w-full md:px-2.5 ${
                        active
                          ? 'border-[var(--accent)]/35 bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                          : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/70 hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                        }`}
                        strokeWidth={1.75}
                      />
                      <span className="truncate">{item.label}</span>
                      {showAlertDot && (
                        <>
                          <span
                            aria-hidden="true"
                            title={`${pendingAlertCount} pending security alerts`}
                            className="ml-auto h-2 w-2 shrink-0 rounded-full bg-[var(--status-warning)]"
                          />
                          <span className="sr-only">
                            {pendingAlertCount} pending security alerts
                          </span>
                        </>
                      )}
                      {showNewsDot && (
                        <span
                          aria-hidden="true"
                          title="Unread release notes"
                          className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          {/* Subtle User Footer Strip (Desktop >=768px) */}
          <div className="hidden shrink-0 border-t border-[var(--border-subtle)] p-2.5 md:block">
            {authUser ? (
              <button
                type="button"
                onClick={() => setTab('account')}
                className="flex w-full items-center gap-2.5 rounded-lg border border-transparent px-2 py-1.5 text-left transition-colors hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]/60"
              >
                {authUser.photoURL ? (
                  <img
                    src={authUser.photoURL}
                    alt={authUser.displayName || resolvedEmail || 'Account avatar'}
                    referrerPolicy="no-referrer"
                    className="h-7 w-7 shrink-0 rounded-full border border-[var(--border-strong)] object-cover"
                  />
                ) : (
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono text-[11px] font-semibold text-[var(--accent)]">
                    {userInitials}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                    {authUser.displayName || resolvedEmail?.split('@')[0] || 'Signed In'}
                  </div>
                  <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                    {resolvedEmail || 'Cloud account'}
                  </div>
                </div>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (authConfigured && onOpenAuth) {
                    onOpenAuth();
                  } else {
                    setTab('account');
                  }
                }}
                className="flex w-full items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <LogIn className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="truncate">
                  {authConfigured ? 'Sign In to Sync' : 'Local Workbench'}
                </span>
              </button>
            )}
          </div>
        </aside>

        {/* Right Pane: Sticky Section Header + Scrollable Body */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-surface)]">
          <header className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 md:flex md:min-h-[60px] md:flex-col md:justify-center md:px-5 md:pr-14">
            <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {activeNav.title}
            </h3>
            <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
              {activeNav.subtitle}
            </p>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto p-4 text-[13px] md:p-5">
            {tab === 'account' && (
              <AccountTab
                authUser={authUser}
                authConfigured={authConfigured}
                onOpenAuth={onOpenAuth}
                onSignOut={onSignOut}
                onUpdateDisplayName={onUpdateDisplayName}
                onResetPassword={onResetPassword}
                cloudSync={cloudSync}
                deviceSecurity={deviceSecurity}
                onNavigateToSync={() => setTab('sync')}
              />
            )}

            {tab === 'general' && (
              <GeneralTab
                theme={theme}
                onSetTheme={onSetTheme}
                fontSize={fontSize}
                onSetFontSize={onSetFontSize}
                storageMode={storageMode}
                diskAvailable={diskAvailable}
                onSetStorageMode={onSetStorageMode}
                aiSettings={aiSettings}
                onUpdateAiSettings={onUpdateAiSettings}
                onRefreshCapabilities={onRefreshCapabilities}
                solidMode={solidMode}
                onSetSolidMode={onSetSolidMode}
                reducedMotion={reducedMotion}
                onSetReducedMotion={onSetReducedMotion}
                audioEnabled={audioEnabled}
                onSetAudioEnabled={onSetAudioEnabled}
                onPreviewLogin={onPreviewLogin}
              />
            )}

            {tab === 'ai' && (
              <AiVaultTab
                aiSettings={aiSettings}
                onUpdateAiSettings={onUpdateAiSettings}
                capabilities={capabilities}
                onRefreshCapabilities={onRefreshCapabilities}
                adminKeyLock={adminKeyLock}
                onUnlockAdminKey={onUnlockAdminKey}
                onLockAdminKey={onLockAdminKey}
              />
            )}

            {tab === 'compiler' && (
              <CompilerTab
                cppStandard={cppStandard}
                onSetCppStandard={onSetCppStandard}
                buildMode={buildMode}
                onSetBuildMode={onSetBuildMode}
                pseudocodeDialect={pseudocodeDialect}
                onSetPseudocodeDialect={onSetPseudocodeDialect}
                capabilities={capabilities}
                onRefreshCapabilities={onRefreshCapabilities}
                deepCheck={deepCheck}
                onSetDeepCheck={onSetDeepCheck}
                strictMode={strictMode}
                onSetStrictMode={onSetStrictMode}
              />
            )}

            {tab === 'sync' && (
              <SyncDevicesTab
                cloudSync={cloudSync}
                authUserEmail={resolvedEmail}
                localFiles={localFiles}
              />
            )}

            {tab === 'news' && <NewsTab onOpenWhatsNew={onOpenWhatsNew} />}
          </div>
        </div>
      </div>
    </div>
  );
};
