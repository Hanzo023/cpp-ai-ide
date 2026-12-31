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
  onRestoreWorkspaceFiles?: (files: WorkspaceFile[]) => Promise<void>;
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
  onOpenSyncPanel?: () => void;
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
        subtitle: 'Identity, login alerts, and active sessions',
        icon: User,
      },
      {
        id: 'sync',
        label: 'Sync & Devices',
        title: 'Sync & Devices',
        subtitle: 'Workspace sync, file transfer, and snapshots',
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
        title: 'General',
        subtitle: 'Theme, editor typography, storage, and runner URL',
        icon: SlidersHorizontal,
      },
      {
        id: 'ai',
        label: 'AI & Vault',
        title: 'AI & Vault',
        subtitle: 'Provider defaults and local AES-256-GCM key vault',
        icon: KeyRound,
      },
      {
        id: 'compiler',
        label: 'Compiler & Checkers',
        title: 'Compiler & Checkers',
        subtitle: 'C++ standard, build scope, and static analyzers',
        icon: Terminal,
      },
      {
        id: 'news',
        label: 'News & Updates',
        title: 'News & Updates',
        subtitle: 'Release history and recent changes',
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
  onRestoreWorkspaceFiles,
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
  onOpenSyncPanel,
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
        className="v3-modal-backdrop absolute inset-0 cursor-default border-0 p-0"
        onClick={onClose}
      />

      {/* Spacious Softglass Studio Modal Frame (1120x760 desktop, full-height sheet mobile) */}
      <div className="v3-glass-modal v3-panel-enter relative z-10 flex h-[min(92dvh,760px)] w-[calc(100vw-16px)] max-w-[1120px] flex-col overflow-hidden rounded-lg text-[var(--text-primary)] md:h-[min(760px,88dvh)] md:min-h-[540px] md:w-[min(1120px,92vw)] md:flex-row">
        {/* Single Close Button (aligned in top bar on mobile, sticky pane header on desktop) */}
        <button
          type="button"
          aria-label="Close settings"
          data-testid="settings-close-btn"
          onClick={onClose}
          className="vesper-icon-ghost absolute right-1.5 top-0.5 z-20 inline-flex min-h-[44px] min-w-[44px] items-center justify-center md:right-3.5 md:top-3 md:h-8 md:min-h-0 md:w-8 md:min-w-0"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>

        {/* Left Navigation Rail (Desktop >=768px: 220px) / Mobile Horizontal Tab Strip */}
        <aside className="v3-glass-modal-rail flex min-w-0 shrink-0 flex-col border-b md:w-[220px] md:border-b-0 md:border-r">
          <div className="flex h-11 shrink-0 items-center border-b border-[var(--glass-modal-divider)] px-4 pr-12 md:h-14 md:px-4 md:pr-4">
            <h2 className="truncate text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
              Settings
            </h2>
          </div>

          <nav
            aria-label="Settings sections"
            className="no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto px-2 py-1.5 md:min-h-0 md:flex-1 md:flex-col md:items-stretch md:gap-4 md:overflow-y-auto md:overflow-x-hidden md:px-2.5 md:py-3.5"
          >
            {NAV_GROUPS.map((group) => (
              <div key={group.heading} className="contents md:block md:space-y-0.5">
                <div className="hidden px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)] md:block">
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
                      className={`inline-flex min-h-[44px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium md:min-h-[34px] md:w-full md:px-2.5 ${
                        active
                          ? 'v3-active-pill border-[color-mix(in_srgb,var(--accent)_45%,var(--glass-pill-border))] text-[var(--text-primary)]'
                          : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)]'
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
          <div className="hidden shrink-0 border-t border-[var(--glass-modal-divider)] p-2 md:block">
            {authUser ? (
              <button
                type="button"
                onClick={() => setTab('account')}
                className="flex w-full items-center gap-2 rounded-md border border-transparent px-1.5 py-1.5 text-left transition-colors hover:border-[var(--glass-border)] hover:bg-[var(--glass-hover-bg)]"
              >
                {authUser.photoURL ? (
                  <img
                    src={authUser.photoURL}
                    alt={authUser.displayName || resolvedEmail || 'Account avatar'}
                    referrerPolicy="no-referrer"
                    className="h-6 w-6 shrink-0 rounded-full border border-[var(--glass-border-highlight)] object-cover"
                  />
                ) : (
                  <span className="v3-glass-badge inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-semibold text-[var(--accent)]">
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
                className="v3-glass-btn flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium"
              >
                <LogIn className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="truncate">
                  {authConfigured ? 'Sign In to Sync' : 'Local Workbench'}
                </span>
              </button>
            )}
          </div>
        </aside>

        {/* Right Pane: Sticky Section Header + Independent Contained Scroller */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="v3-glass-modal-header shrink-0 border-b px-4 py-2.5 md:flex md:h-14 md:flex-col md:justify-center md:px-7 md:pr-14">
            <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {activeNav.title}
            </h3>
            <p className="truncate text-xs text-[var(--text-secondary)]">
              {activeNav.subtitle}
            </p>
          </header>

          <div className="v3-scroll-contain min-h-0 flex-1 overflow-y-auto px-4 py-4 text-[13px] md:px-7 md:py-6">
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
                onRestoreWorkspaceFiles={onRestoreWorkspaceFiles}
                onOpenSyncPanel={onOpenSyncPanel}
              />
            )}

            {tab === 'news' && <NewsTab onOpenWhatsNew={onOpenWhatsNew} />}
          </div>
        </div>
      </div>
    </div>
  );
};
