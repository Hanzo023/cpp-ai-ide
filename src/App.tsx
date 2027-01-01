import type React from 'react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { LATEST_UPDATE_ID } from '@shared/changelog';
import { DEFAULT_GEMINI_FAST_MODEL } from '@shared/geminiModels';
import { SUPPORTED_LANGUAGES, detectLanguageFromFilename } from '@shared/languages';
import { applySearchReplacePatch, computeSha256 } from '@shared/searchReplace';
import { buildShareUrl, hasShareHash, parseShareHash } from '@shared/shareCodec';
import { getDefaultNewFileBoilerplate, type StarterTemplate } from '@shared/starterTemplates';
import type {
  CapabilitiesResponse,
  CompilerDiagnostic,
  EditorSelectionRange,
  ProposedPatch,
  SupportedLanguageId,
  WorkspaceFile,
} from '@shared/types';
import { AiRail } from '@/components/ai/AiRail';
import { BottomDock } from '@/components/dock/BottomDock';
import type { FailingTestCasePayload } from '@/components/dock/TestCasesTab';
import { CodeEditor, type CodeEditorHandle, type DiffPreviewState } from '@/components/editor/CodeEditor';
import { AnnouncementBannerStack } from '@/components/layout/AnnouncementBanner';
import { FileRail, readNewFileBoilerplateEnabled } from '@/components/layout/FileRail';
import { MobileNav } from '@/components/layout/MobileNav';
import { ResizableSplitter } from '@/components/layout/ResizableSplitter';
import { SecurityAlertBanner } from '@/components/layout/SecurityAlertBanner';
import { TopBar } from '@/components/layout/TopBar';
import { AuthModal } from '@/components/modals/AuthModal';
import { MaintenanceScreen } from '@/components/modals/MaintenanceScreen';
import { CommandPalette } from '@/components/modals/CommandPalette';
import type { SyntaxCheckPreviewResult } from '@/components/modals/ImportFileModal';
import type { SettingsTab } from '@/components/modals/SettingsModal';
import { SyncMergePromptModal } from '@/components/modals/SyncMergePromptModal';
import { SyncSidePanel } from '@/components/modals/SyncSidePanel';
import type { TemplatesShareTab } from '@/components/modals/TemplatesAndShareModal';
import { useAiAssistant } from '@/hooks/useAiAssistant';
import { isEligibleOwnerCandidate, useAnnouncements, type UseAnnouncementsResult } from '@/hooks/useAnnouncements';
import { useAuth, type UseAuthResult } from '@/hooks/useAuth';
import { useCloudSync } from '@/hooks/useCloudSync';
import { useCompiler } from '@/hooks/useCompiler';
import { useDebugger } from '@/hooks/useDebugger';
import { useDeviceSecurity } from '@/hooks/useDeviceSecurity';
import { useTheme } from '@/hooks/useTheme';
import { useUiPreferences } from '@/hooks/useUiPreferences';
import { clearAllDirtyDraftsSync, useWorkspace } from '@/hooks/useWorkspace';
import { checkSyntax, fetchCapabilities } from '@/services/apiClient';
import {
  clearLocalSessionId,
  consumeRevokedNotice,
  getOrCreateLocalSessionId,
} from '@/services/securityService';
import { playUiSound } from '@/services/uiAudio';
import { clearProviderKeys } from '@/storage/cryptoVault';
import { setStorageScopeUid } from '@/storage/idbStore';
import {
  buildTestCaseFileKey,
  createTestCaseId,
  loadTestCases,
  saveTestCases,
  type TestCase,
  type TestCaseRunResult,
} from '@/storage/testCasesStore';
import type {
  AdminKeyLockState,
  DockTabId,
  EditorJumpTarget,
  MobileNavTab,
  PanelLayoutState,
  UseThemeResult,
} from '@/types/workbench';

const ExportModal = lazy(() =>
  import('@/components/modals/ExportModal').then((m) => ({ default: m.ExportModal }))
);
const ImportFileModal = lazy(() =>
  import('@/components/modals/ImportFileModal').then((m) => ({ default: m.ImportFileModal }))
);
const SettingsModal = lazy(() =>
  import('@/components/modals/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const WhatsNewModal = lazy(() =>
  import('@/components/modals/WhatsNewModal').then((m) => ({ default: m.WhatsNewModal }))
);
const TemplatesAndShareModal = lazy(() =>
  import('@/components/modals/TemplatesAndShareModal').then((m) => ({
    default: m.TemplatesAndShareModal,
  }))
);
const ForumModal = lazy(() =>
  import('@/components/forum/ForumModal').then((m) => ({ default: m.ForumModal }))
);
const AnnouncementComposerModal =
  typeof __ENABLE_ANNOUNCEMENTS__ !== 'undefined' && __ENABLE_ANNOUNCEMENTS__
    ? lazy(() =>
        import('@/components/modals/AnnouncementComposerModal').then((m) => ({
          default: m.AnnouncementComposerModal,
        }))
      )
    : null;

function resolveUniqueFileName(
  desiredName: string,
  existingFiles: WorkspaceFile[],
  preferSharedPrefix = false
): string {
  const used = new Set(
    existingFiles.flatMap((f) => [
      f.name.toLowerCase(),
      normalizeRelPath(f.path).toLowerCase(),
    ])
  );
  if (!used.has(desiredName.toLowerCase())) {
    return desiredName;
  }

  const dotIdx = desiredName.lastIndexOf('.');
  const stem = dotIdx > 0 ? desiredName.slice(0, dotIdx) : desiredName;
  const ext = dotIdx > 0 ? desiredName.slice(dotIdx) : '';
  const baseStem =
    preferSharedPrefix && !stem.toLowerCase().startsWith('shared_') ? `shared_${stem}` : stem;

  if (!used.has(`${baseStem}${ext}`.toLowerCase())) {
    return `${baseStem}${ext}`;
  }

  let idx = 2;
  while (used.has(`${baseStem}_${idx}${ext}`.toLowerCase())) {
    idx += 1;
  }
  return `${baseStem}_${idx}${ext}`;
}

const VALID_DOCK_TABS = new Set<DockTabId>([
  'console',
  'tests',
  'problems',
  'step',
  'assembly',
  'sql',
  'preview',
]);

function extractDriveUrlFromText(text: string): string | null {
  const match = text.trim().match(/https?:\/\/(?:drive|docs)\.google\.com\/[^\s"'<>]+/i);
  return match ? match[0] : null;
}

function normalizeRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function findBestMatchingFile(
  rawPath: string,
  allFiles: WorkspaceFile[]
): WorkspaceFile | null {
  const normRaw = normalizeRelPath(rawPath);
  if (!normRaw) return null;

  const exactPath = allFiles.find((f) => normalizeRelPath(f.path || f.name) === normRaw);
  if (exactPath) return exactPath;

  const suffixMatches = allFiles
    .filter((f) => {
      const fp = normalizeRelPath(f.path || f.name);
      return fp.length > 0 && normRaw.endsWith(`/${fp}`);
    })
    .sort(
      (a, b) =>
        normalizeRelPath(b.path || b.name).length - normalizeRelPath(a.path || a.name).length
    );
  if (suffixMatches.length > 0) return suffixMatches[0];

  if (!normRaw.includes('/')) {
    const baseMatches = allFiles.filter((f) => f.name === normRaw);
    if (baseMatches.length === 1) return baseMatches[0];
  }

  return null;
}

const LAYOUT_KEY = 'cpp_studio_layout';
const FONT_SIZE_KEY = 'cpp_studio_font_size';
const LAST_SEEN_UPDATE_KEY = 'cpp_studio_last_seen_update_id';
const COMPACT_WORKBENCH_BREAKPOINT = 1280;
const MIN_DESKTOP_EDITOR_WIDTH = 420;
interface StoredLayout extends PanelLayoutState {
  bottomDockMinimized: boolean;
}
function getDefaultLayout(): StoredLayout {
  const desktop = typeof window === 'undefined' || window.innerWidth >= COMPACT_WORKBENCH_BREAKPOINT;
  const compactHeight =
    typeof window !== 'undefined' &&
    (window.innerWidth < COMPACT_WORKBENCH_BREAKPOINT || window.innerHeight < 760);
  return {
    leftRailOpen: desktop,
    leftRailWidth: 240,
    bottomDockOpen: true,
    bottomDockHeight: compactHeight ? 180 : 240,
    bottomDockMinimized: false,
    activeDockTab: 'console',
    aiRailOpen: desktop,
    aiRailWidth: 340,
    focusMode: false,
    mobileTab: 'code',
  };
}
function readLayout(): StoredLayout {
  const def = getDefaultLayout();
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return def;
    const parsed = { ...def, ...JSON.parse(raw) } as Record<string, unknown>;
    const mobileTab: MobileNavTab =
      parsed.mobileTab === 'code' ||
      parsed.mobileTab === 'console' ||
      parsed.mobileTab === 'ai' ||
      parsed.mobileTab === 'files'
        ? parsed.mobileTab
        : 'code';
    const activeDockTab: DockTabId =
      typeof parsed.activeDockTab === 'string' &&
      VALID_DOCK_TABS.has(parsed.activeDockTab as DockTabId)
        ? (parsed.activeDockTab as DockTabId)
        : def.activeDockTab;
    const rawAiOpen =
      typeof parsed.aiRailOpen === 'boolean'
        ? parsed.aiRailOpen
        : typeof parsed.rightRailOpen === 'boolean'
          ? parsed.rightRailOpen
          : def.aiRailOpen;
    const rawAiWidth =
      typeof parsed.aiRailWidth === 'number' && Number.isFinite(parsed.aiRailWidth)
        ? parsed.aiRailWidth
        : typeof parsed.rightRailWidth === 'number' && Number.isFinite(parsed.rightRailWidth)
          ? parsed.rightRailWidth
          : def.aiRailWidth;
    const normalized: StoredLayout = {
      leftRailOpen: typeof parsed.leftRailOpen === 'boolean' ? parsed.leftRailOpen : def.leftRailOpen,
      leftRailWidth:
        typeof parsed.leftRailWidth === 'number' && Number.isFinite(parsed.leftRailWidth)
          ? Math.min(380, Math.max(180, parsed.leftRailWidth))
          : def.leftRailWidth,
      bottomDockOpen:
        typeof parsed.bottomDockOpen === 'boolean' ? parsed.bottomDockOpen : def.bottomDockOpen,
      bottomDockHeight:
        typeof parsed.bottomDockHeight === 'number' && Number.isFinite(parsed.bottomDockHeight)
          ? Math.max(34, parsed.bottomDockHeight)
          : def.bottomDockHeight,
      bottomDockMinimized:
        typeof parsed.bottomDockMinimized === 'boolean'
          ? parsed.bottomDockMinimized
          : def.bottomDockMinimized,
      activeDockTab,
      aiRailOpen: rawAiOpen,
      aiRailWidth: Math.min(520, Math.max(280, rawAiWidth)),
      focusMode: typeof parsed.focusMode === 'boolean' ? parsed.focusMode : def.focusMode,
      mobileTab,
    };
    return typeof window !== 'undefined' && window.innerWidth < COMPACT_WORKBENCH_BREAKPOINT
      ? {
          ...normalized,
          leftRailOpen: false,
          aiRailOpen: false,
          bottomDockHeight:
            window.innerHeight < 760
              ? Math.min(normalized.bottomDockHeight, 200)
              : normalized.bottomDockHeight,
        }
      : normalized;
  } catch {
    return def;
  }
}

type UiPreferencesState = ReturnType<typeof useUiPreferences>;

interface AuthenticatedWorkbenchProps {
  themeState: UseThemeResult;
  uiPrefs: UiPreferencesState;
  auth: UseAuthResult;
  announcements: UseAnnouncementsResult;
  verifiedUid: string | null;
  isVerifiedSession: boolean;
  revokedNotice: string | null;
  onRevokedNoticeChange: (notice: string | null) => void;
}

export const App: React.FC = () => {
  const themeState = useTheme();
  const uiPrefs = useUiPreferences();
  const auth = useAuth();
  const isVerifiedSession = Boolean(auth.user && auth.user.emailVerified);
  const authGateActive = auth.configured && !isVerifiedSession;
  const verifiedUid = auth.configured ? (isVerifiedSession ? auth.user?.uid ?? null : null) : null;

  const announcements = useAnnouncements(isVerifiedSession ? auth.user : null, {
    audioEnabled: uiPrefs.audioEnabled,
  });
  const [revokedNotice, setRevokedNotice] = useState<string | null>(() => consumeRevokedNotice());
  const [ownerAuthRequested, setOwnerAuthRequested] = useState(false);

  // Synchronously scope IndexedDB by verified UID before AuthenticatedWorkbench mounts
  const lastScopedUidRef = useRef<string | null | undefined>(undefined);
  if (lastScopedUidRef.current !== verifiedUid) {
    if (lastScopedUidRef.current !== undefined) {
      clearAllDirtyDraftsSync();
    }
    lastScopedUidRef.current = verifiedUid;
    setStorageScopeUid(verifiedUid);
  }

  // Play login chime only when transitioning from signed-out/unverified to verified signed-in
  const prevAuthStateRef = useRef<{ ready: boolean; uid: string | null }>({
    ready: false,
    uid: null,
  });
  useEffect(() => {
    if (auth.loading) return;
    if (!prevAuthStateRef.current.ready) {
      prevAuthStateRef.current = { ready: true, uid: verifiedUid };
      return;
    }
    if (!prevAuthStateRef.current.uid && verifiedUid) {
      playUiSound('login', uiPrefs.audioEnabled);
    }
    prevAuthStateRef.current = { ready: true, uid: verifiedUid };
  }, [auth.loading, verifiedUid, uiPrefs.audioEnabled]);

  const handleGateSignOut = useCallback(async () => {
    if (auth.user?.uid) {
      clearLocalSessionId(auth.user.uid);
    }
    clearAllDirtyDraftsSync();
    setStorageScopeUid(null);
    await auth.signOut();
  }, [auth]);

  // Clear owner login override once signed in
  useEffect(() => {
    if (isVerifiedSession && ownerAuthRequested) {
      setOwnerAuthRequested(false);
    }
  }, [isVerifiedSession, ownerAuthRequested]);

  const maintenanceActive = announcements.enabled && announcements.maintenance.enabled;
  const checkingOwnerAccess =
    maintenanceActive &&
    isVerifiedSession &&
    isEligibleOwnerCandidate(auth.user) &&
    !announcements.capabilityResolved;
  const isOwnerBypass =
    isVerifiedSession && announcements.canAnnounce;

  // Show maintenance lock screen to all non-owners (signed-out or signed-in) whenever active.
  // Owners can sign in via the discreet "Owner Sign In" button to disable maintenance.
  if (maintenanceActive && !isOwnerBypass && !ownerAuthRequested) {
    return (
      <>
        <Toaster theme={themeState.theme} position="bottom-right" />
        <MaintenanceScreen
          maintenance={announcements.maintenance}
          checkingOwner={checkingOwnerAccess}
          isSignedIn={isVerifiedSession}
          userEmail={auth.user?.email ?? null}
          onRetry={announcements.refreshMaintenanceStatus}
          onOwnerSignIn={auth.configured ? () => setOwnerAuthRequested(true) : undefined}
          onSignOut={isVerifiedSession ? handleGateSignOut : undefined}
        />
      </>
    );
  }

  if (authGateActive) {
    return (
      <div
        role="application"
        data-testid="auth-gate-shell"
        className="v3-ambient-shell relative flex h-dvh-screen w-full flex-col overflow-hidden text-[var(--text-primary)]"
      >
        <Toaster theme={themeState.theme} position="bottom-right" />
        <AuthModal
          open
          gateMode
          configured={auth.configured}
          isNative={auth.isNative}
          loading={auth.loading}
          error={auth.error}
          user={auth.user}
          rememberMe={auth.rememberMe}
          onChangeRememberMe={auth.setRememberMe}
          onSignIn={auth.signIn}
          onSignUp={auth.signUp}
          onSignInGoogle={auth.signInGoogle}
          onResetPassword={auth.resetPassword}
          onResendVerification={auth.resendVerification}
          onRefreshVerification={auth.refreshVerification}
          onSignOut={handleGateSignOut}
          onClearError={auth.clearError}
          notice={revokedNotice}
          onDismissNotice={() => setRevokedNotice(null)}
          announcementBanner={
            announcements.enabled && announcements.visibleAnnouncements.length > 0 ? (
              <AnnouncementBannerStack
                compact
                announcements={announcements.visibleAnnouncements}
                onDismiss={announcements.dismissAnnouncement}
              />
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <AuthenticatedWorkbench
      key={verifiedUid ?? 'local'}
      themeState={themeState}
      uiPrefs={uiPrefs}
      auth={auth}
      announcements={announcements}
      verifiedUid={verifiedUid}
      isVerifiedSession={isVerifiedSession}
      revokedNotice={revokedNotice}
      onRevokedNoticeChange={setRevokedNotice}
    />
  );
};

const AuthenticatedWorkbench: React.FC<AuthenticatedWorkbenchProps> = ({
  themeState,
  uiPrefs,
  auth,
  announcements,
  verifiedUid,
  isVerifiedSession,
  revokedNotice,
  onRevokedNoticeChange,
}) => {
  const { theme, setTheme, toggleTheme, monacoTheme } = themeState;
  const [announceModalOpen, setAnnounceModalOpen] = useState(false);
  const [capabilities, setCapabilities] = useState<CapabilitiesResponse | null>(null);
  const [capabilitiesResolved, setCapabilitiesResolved] = useState(false);
  const [layout, setLayout] = useState<StoredLayout>(readLayout);
  const [fontSize, setFontSize] = useState<number>(() => {
    const n = Number(localStorage.getItem(FONT_SIZE_KEY));
    return Number.isFinite(n) && n >= 12 && n <= 22 ? n : 15;
  });
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440
  );
  const [cursorLine, setCursorLine] = useState(1);
  const [selection, setSelection] = useState<EditorSelectionRange>();
  const [activeFileHash, setActiveFileHash] = useState<string | null>(null);
  const [jumpTarget, setJumpTarget] = useState<EditorJumpTarget | null>(null);
  const [highlightedSourceLine, setHighlightedSourceLine] = useState<number | null>(null);
  const [debugEntryFileId, setDebugEntryFileId] = useState<string | null>(null);
  const [diffPreview, setDiffPreview] = useState<DiffPreviewState | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(undefined);
  const [syncPanelOpen, setSyncPanelOpen] = useState(false);
  const [whatsNewForcedOpen, setWhatsNewForcedOpen] = useState(false);
  const [lastSeenUpdateId, setLastSeenUpdateId] = useState<string | null>(() => {
    try {
      return typeof localStorage !== 'undefined'
        ? localStorage.getItem(LAST_SEEN_UPDATE_KEY)
        : null;
    } catch {
      return null;
    }
  });
  const [exportOpen, setExportOpen] = useState(false);
  const [templatesShareModalTab, setTemplatesShareModalTab] = useState<TemplatesShareTab | null>(
    null
  );
  const [forumOpen, setForumOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [loginPreviewOpen, setLoginPreviewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importInitialFiles, setImportInitialFiles] = useState<File[] | undefined>(undefined);
  const [importInitialImageBlob, setImportInitialImageBlob] = useState<Blob | null>(null);
  const [importInitialDriveUrl, setImportInitialDriveUrl] = useState<string | undefined>(undefined);
  const [isDragOverShell, setIsDragOverShell] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState<string | null>(null);
  const [lastRunPulse, setLastRunPulse] = useState<'pass' | 'fail' | null>(null);
  const editorRef = useRef<CodeEditorHandle>(null);
  const centerColumnRef = useRef<HTMLDivElement>(null);
  const diagStepIdxRef = useRef(0);
  const jumpNonceRef = useRef(0);
  const dragDepthRef = useRef(0);
  const prevWidthRef = useRef(viewportWidth);
  const lastCapSyncRef = useRef(0);
  const capabilitiesResolvedRef = useRef(false);
  const pulseTimerRef = useRef<number | null>(null);
  const prevCompilerStatusRef = useRef<string>('idle');
  const prevSyncedAtRef = useRef<{ ready: boolean; ts: number | null }>({
    ready: false,
    ts: null,
  });
  const lastRemoteSyncAtRef = useRef<number | null>(null);
  const hydratedShareHashRef = useRef<string | null>(null);
  const workspaceFilesRef = useRef<WorkspaceFile[]>([]);



  useEffect(() => {
    if (!announcements.canAnnounce && announceModalOpen) {
      setAnnounceModalOpen(false);
    }
  }, [announcements.canAnnounce, announceModalOpen]);

  const refreshCapabilities = useCallback(async (force = true, signal?: AbortSignal) => {
    try {
      const fresh = await fetchCapabilities(force, signal);
      if (signal?.aborted) return;
      lastCapSyncRef.current = Date.now();
      setCapabilities(fresh);
    } catch {
      if (signal?.aborted) return;
      if (!capabilitiesResolvedRef.current) setCapabilities(null);
    } finally {
      if (!signal?.aborted) {
        capabilitiesResolvedRef.current = true;
        setCapabilitiesResolved(true);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refreshCapabilities(false, controller.signal);
    const syncOnReturn = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastCapSyncRef.current < 2500) return;
      void refreshCapabilities(true, controller.signal);
    };
    const onResize = () => {
      const w = window.innerWidth;
      if (
        prevWidthRef.current >= COMPACT_WORKBENCH_BREAKPOINT &&
        w < COMPACT_WORKBENCH_BREAKPOINT
      ) {
        setLayout((p) => ({ ...p, leftRailOpen: false, aiRailOpen: false }));
      }
      prevWidthRef.current = w;
      setViewportWidth(w);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('focus', syncOnReturn);
    document.addEventListener('visibilitychange', syncOnReturn);
    return () => {
      controller.abort();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('focus', syncOnReturn);
      document.removeEventListener('visibilitychange', syncOnReturn);
    };
  }, [refreshCapabilities]);

  // Auto-recover when the backend was transiently unreachable (e.g., Render deploy rollover)
  useEffect(() => {
    if (!capabilitiesResolved || capabilities !== null) return;
    let cancelled = false;
    let timer: number | null = null;
    const controller = new AbortController();
    const delays = [2000, 4000, 8000, 15000];
    let attempt = 0;

    const scheduleNext = () => {
      if (cancelled) return;
      const delay = delays[Math.min(attempt, delays.length - 1)];
      attempt += 1;
      timer = window.setTimeout(() => {
        if (cancelled) return;
        void fetchCapabilities(true, controller.signal)
          .then((fresh) => {
            if (cancelled || controller.signal.aborted) return;
            lastCapSyncRef.current = Date.now();
            setCapabilities(fresh);
          })
          .catch(() => {
            scheduleNext();
          });
      }, delay);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      controller.abort();
    };
  }, [capabilitiesResolved, capabilities]);

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
      localStorage.setItem(FONT_SIZE_KEY, String(fontSize));
    } catch {
      /* ignore */
    }
  }, [layout, fontSize]);

  const workspace = useWorkspace(
    Boolean(capabilities?.diskWorkspaceAvailable),
    capabilitiesResolved,
    verifiedUid,
    true
  );
  const authUid = verifiedUid;
  const localSessionId = useMemo(
    () => (authUid ? getOrCreateLocalSessionId(authUid) : null),
    [authUid]
  );
  const cloudSync = useCloudSync({
    uid: authUid,
    files: workspace.files,
    onApplyRemoteFiles: workspace.applySyncedFiles,
    enabled: auth.configured && isVerifiedSession,
    sessionId: localSessionId,
  });

  const handleForceSignOut = useCallback(async () => {
    if (authUid) {
      clearLocalSessionId(authUid);
    }
    await clearProviderKeys().catch(() => {
      // Best-effort local API key wipe on forced remote revocation
    });
    clearAllDirtyDraftsSync();
    const latestNotice = consumeRevokedNotice();
    if (latestNotice) {
      onRevokedNoticeChange(latestNotice);
    }
    setStorageScopeUid(null);
    await auth.signOut();
  }, [auth, authUid, onRevokedNoticeChange]);

  const deviceSecurity = useDeviceSecurity({
    uid: authUid,
    email: isVerifiedSession ? (auth.user?.email ?? null) : null,
    enabled: auth.configured && isVerifiedSession,
    currentDevice: cloudSync.device,
    otherDevices: cloudSync.otherDevices,
    onForceSignOut: handleForceSignOut,
  });

  useEffect(() => {
    if (deviceSecurity.revokedNotice) {
      onRevokedNoticeChange(deviceSecurity.revokedNotice);
    }
  }, [deviceSecurity.revokedNotice, onRevokedNoticeChange]);

  const handleSignOut = useCallback(() => {
    if (authUid) {
      clearLocalSessionId(authUid);
    }
    clearAllDirtyDraftsSync();
    setStorageScopeUid(null);
    void auth.signOut();
  }, [auth, authUid]);
  const compiler = useCompiler({
    activeFile: workspace.activeFile,
    files: workspace.files,
    capabilities,
  });
  workspaceFilesRef.current = workspace.files;

  // Hydrate zero-backend shareable permalinks (#s=...) on boot and hashchange
  // without clobbering any existing user workspace files.
  useEffect(() => {
    if (typeof window === 'undefined' || workspace.isLoading) return;

    let cancelled = false;
    const clearShareHash = () => {
      try {
        const cleanUrl = `${window.location.pathname}${window.location.search}`;
        window.history.replaceState(window.history.state, '', cleanUrl);
      } catch {
        // Ignore restricted history environments
      }
    };

    const hydrateCurrentHash = async () => {
      const currentHash = window.location.hash;
      if (!hasShareHash(currentHash)) return;
      if (hydratedShareHashRef.current === currentHash) return;
      hydratedShareHashRef.current = currentHash;

      const parsed = await parseShareHash(currentHash);
      if (cancelled || !parsed) return;

      clearShareHash();

      if (!parsed.ok) {
        toast.error(parsed.error);
        return;
      }

      const uniqueName = resolveUniqueFileName(
        parsed.payload.name,
        workspaceFilesRef.current,
        true
      );
      try {
        await workspace.createFile(uniqueName, parsed.payload.code, parsed.payload.language);
        if (parsed.payload.stdin) {
          compiler.setBatchStdin(parsed.payload.stdin);
        }
        toast.success(
          parsed.payload.stdin
            ? `Opened shared snippet as ${uniqueName} (with stdin)`
            : `Opened shared snippet as ${uniqueName}`
        );
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : 'Failed to open shared snippet in workspace.'
        );
      }
    };

    void hydrateCurrentHash();
    const onHashChange = () => {
      void hydrateCurrentHash();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [compiler.setBatchStdin, workspace.createFile, workspace.isLoading]);

  // Trigger polite earcon + subtle TopBar pulse when a run finishes
  useEffect(() => {
    const prev = prevCompilerStatusRef.current;
    const curr = compiler.status;
    prevCompilerStatusRef.current = curr;
    const wasActive = prev === 'compiling' || prev === 'running' || prev === 'waiting_stdin';
    if (!wasActive || (curr !== 'done' && curr !== 'error')) return;

    const pulse: 'pass' | 'fail' = curr === 'done' ? 'pass' : 'fail';
    playUiSound(curr === 'done' ? 'pass' : 'error', uiPrefs.audioEnabled);
    setLastRunPulse(pulse);
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
    }
    pulseTimerRef.current = window.setTimeout(() => {
      pulseTimerRef.current = null;
      setLastRunPulse(null);
    }, 650);
  }, [compiler.status, uiPrefs.audioEnabled]);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
    };
  }, []);

  // Play subtle sync click when cloud sync completes a new cycle
  useEffect(() => {
    const ts = cloudSync.lastSyncedAt ?? null;
    if (!prevSyncedAtRef.current.ready) {
      if (ts !== null) {
        prevSyncedAtRef.current = { ready: true, ts };
      }
      return;
    }
    if (ts !== null && ts !== prevSyncedAtRef.current.ts) {
      playUiSound('sync', uiPrefs.audioEnabled);
      prevSyncedAtRef.current = { ready: true, ts };
    }
  }, [cloudSync.lastSyncedAt, uiPrefs.audioEnabled]);

  // Notify when another signed-in device syncs updated files into this workspace
  useEffect(() => {
    const notice = cloudSync.lastRemoteSyncNotice;
    if (!notice || notice.at === lastRemoteSyncAtRef.current) return;
    lastRemoteSyncAtRef.current = notice.at;
    const fileLabel = notice.count === 1 ? 'file' : 'files';
    toast.info(`Synced ${notice.count} updated ${fileLabel} from ${notice.fromLabel}`);
  }, [cloudSync.lastRemoteSyncNotice]);

  // Support deep link ?openSettings=account (e.g. from Gmail login alert action)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('openSettings') === 'account') {
        setSettingsInitialTab('account');
        setSettingsOpen(true);
        url.searchParams.delete('openSettings');
        const nextUrl = `${url.pathname}${url.search}${url.hash}`;
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    } catch {
      // Ignore malformed URLs in restricted environments
    }
  }, []);
  const handleCapabilitiesRecovered = useCallback((fresh: CapabilitiesResponse) => {
    lastCapSyncRef.current = Date.now();
    capabilitiesResolvedRef.current = true;
    setCapabilities(fresh);
    setCapabilitiesResolved(true);
  }, []);

  const dbg = useDebugger({
    activeFile: workspace.activeFile,
    files: workspace.files,
    cppStandard: compiler.cppStandard,
    buildMode: compiler.buildMode,
    pseudocodeDialect: compiler.pseudocodeDialect,
    capabilities,
    capabilitiesResolved,
    onCapabilitiesRecovered: handleCapabilitiesRecovered,
  });

  const openSettingsOnTab = useCallback((targetTab?: SettingsTab) => {
    setSettingsInitialTab(targetTab);
    setSettingsOpen(true);
  }, []);

  const markUpdatesSeen = useCallback(() => {
    setLastSeenUpdateId(LATEST_UPDATE_ID);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LAST_SEEN_UPDATE_KEY, LATEST_UPDATE_ID);
      }
    } catch {
      // Ignore storage restrictions
    }
    void cloudSync.mirrorSeenUpdateId(LATEST_UPDATE_ID);
  }, [cloudSync]);

  useEffect(() => {
    if (
      cloudSync.device?.lastSeenUpdateId === LATEST_UPDATE_ID &&
      lastSeenUpdateId !== LATEST_UPDATE_ID
    ) {
      setLastSeenUpdateId(LATEST_UPDATE_ID);
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LAST_SEEN_UPDATE_KEY, LATEST_UPDATE_ID);
        }
      } catch {
        // Ignore storage restrictions
      }
    }
  }, [cloudSync.device?.lastSeenUpdateId, lastSeenUpdateId]);

  const hasUnreadUpdates =
    lastSeenUpdateId !== LATEST_UPDATE_ID &&
    cloudSync.device?.lastSeenUpdateId !== LATEST_UPDATE_ID;
  const isAutomatedWebdriver =
    typeof navigator !== 'undefined' && navigator.webdriver === true;
  const openWhatsNew = useCallback(() => {
    setSettingsOpen(false);
    setSettingsInitialTab(undefined);
    setWhatsNewForcedOpen(true);
  }, []);

  const syncMergeModalOpen = cloudSync.shouldPromptMerge;
  const whatsNewModalOpen =
    whatsNewForcedOpen ||
    (!settingsOpen &&
      !cloudSync.shouldPromptMerge &&
      hasUnreadUpdates &&
      !isAutomatedWebdriver);

  const applyEditorPatch = useCallback(
    (fileName: string, updatedContent: string, startLine?: number, endLine?: number) =>
      workspace.activeFile?.name === fileName
        ? editorRef.current?.applyPatchContent(updatedContent, startLine, endLine) ?? false
        : false,
    [workspace.activeFile?.name]
  );
  const handleAdminKeyLockChange = useCallback((nextLock: AdminKeyLockState) => {
    setCapabilities((prev) => (prev ? { ...prev, adminKeyLock: nextLock } : prev));
  }, []);

  const terminalOutput = useMemo(
    () => [compiler.stdout, compiler.stderr].filter(Boolean).join('\n'),
    [compiler.stdout, compiler.stderr]
  );
  const ai = useAiAssistant({
    activeFile: workspace.activeFile,
    files: workspace.files,
    diagnostics: compiler.diagnostics,
    foreignDiagnostics: compiler.foreignDiagnostics,
    cursorLine,
    selection,
    terminalOutput,
    capabilities,
    onAdminKeyLockChange: handleAdminKeyLockChange,
    updateFileContent: workspace.updateFileContent,
    applyEditorPatch,
  });

  const activeTestFileKey = useMemo(
    () => buildTestCaseFileKey(workspace.activeFile),
    [workspace.activeFile?.id, workspace.activeFile?.path, workspace.activeFile?.name]
  );
  const [testCases, setTestCases] = useState<TestCase[]>(() =>
    loadTestCases(buildTestCaseFileKey(workspace.activeFile))
  );
  const [testResults, setTestResults] = useState<Record<string, TestCaseRunResult>>({});

  useEffect(() => {
    setTestCases(loadTestCases(activeTestFileKey));
    setTestResults({});
  }, [activeTestFileKey]);

  const handleChangeTestCases = useCallback(
    (next: TestCase[]) => {
      setTestCases(next);
      saveTestCases(activeTestFileKey, next);
    },
    [activeTestFileKey]
  );

  const handleImportTestCases = useCallback(
    (incoming: TestCase[]) => {
      if (incoming.length === 0) return;
      const stamped = incoming.map((tc) => ({ ...tc, id: createTestCaseId() }));
      setTestCases((prev) => {
        const merged = [...prev, ...stamped];
        saveTestCases(activeTestFileKey, merged);
        return merged;
      });
      setLayout((p) => ({
        ...p,
        focusMode: false,
        bottomDockOpen: true,
        bottomDockMinimized: false,
        bottomDockHeight: Math.max(
          viewportWidth >= 768 && viewportWidth < COMPACT_WORKBENCH_BREAKPOINT ? 180 : 240,
          p.bottomDockHeight
        ),
        activeDockTab: 'tests',
        mobileTab: 'console',
      }));
      toast.success(
        `Added ${stamped.length} test ${stamped.length === 1 ? 'case' : 'cases'} to Test Runner.`
      );
    },
    [activeTestFileKey, viewportWidth]
  );

  const activeContent = workspace.activeFile?.content;
  useEffect(() => {
    let active = true;
    if (activeContent === undefined) {
      setActiveFileHash(null);
      return;
    }
    void computeSha256(activeContent).then((h) => {
      if (active) setActiveFileHash(h);
    });
    return () => {
      active = false;
    };
  }, [activeContent]);

  const openImportModal = useCallback(
    (opts?: { files?: File[]; imageBlob?: Blob | null; driveUrl?: string }) => {
      setImportInitialFiles(opts?.files);
      setImportInitialImageBlob(opts?.imageBlob ?? null);
      setImportInitialDriveUrl(opts?.driveUrl);
      setImportOpen(true);
    },
    []
  );

  const closeImportModal = useCallback(() => {
    setImportOpen(false);
    setImportInitialFiles(undefined);
    setImportInitialImageBlob(null);
    setImportInitialDriveUrl(undefined);
  }, []);

  // Global clipboard screenshot paste (ignores plain-text pastes so Monaco/inputs behave normally)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (importOpen) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            openImportModal({ imageBlob: blob });
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [importOpen, openImportModal]);

  const handleCheckImportedSyntax = useCallback(
    async (code: string, language: SupportedLanguageId): Promise<SyntaxCheckPreviewResult> => {
      const ext =
        language === 'c'
          ? 'c'
          : language === 'python'
            ? 'py'
            : language === 'javascript'
              ? 'js'
              : language === 'typescript'
                ? 'ts'
                : 'cpp';
      try {
        const res = await checkSyntax({
          language,
          files: [{ name: `imported.${ext}`, content: code }],
          entryFile: `imported.${ext}`,
          standard: language === 'cpp' ? compiler.cppStandard : undefined,
          deepCheck: uiPrefs.deepCheck,
          strictMode: uiPrefs.strictMode,
        });
        const diags = res.diagnostics ?? [];
        const hasError = diags.some((d) => d.severity === 'error');
        return {
          ok: !hasError,
          diagnostics: diags.map((d) => ({
            line: d.line,
            message: d.message,
            severity: d.severity,
          })),
        };
      } catch (err) {
        return {
          ok: false,
          diagnostics: [
            {
              line: 1,
              message:
                err instanceof Error
                  ? `Syntax check unavailable: ${err.message}`
                  : 'Syntax check unavailable offline.',
              severity: 'warning',
            },
          ],
        };
      }
    },
    [compiler.cppStandard, uiPrefs.deepCheck, uiPrefs.strictMode]
  );

  const isMobile = viewportWidth < 768;
  const isTablet = viewportWidth >= 768 && viewportWidth < COMPACT_WORKBENCH_BREAKPOINT;
  const defaultExpandedDockHeight = isTablet ? 180 : 240;
  const cppFileCount = useMemo(
    () => workspace.files.filter((f) => f.language === 'cpp' || f.language === 'c').length,
    [workspace.files]
  );
  const openDockTab = useCallback(
    (tab: DockTabId) =>
      setLayout((p) => ({
        ...p,
        focusMode: false,
        bottomDockOpen: true,
        bottomDockMinimized: false,
        bottomDockHeight: Math.max(defaultExpandedDockHeight, p.bottomDockHeight),
        activeDockTab: tab,
        mobileTab: 'console',
      })),
    [defaultExpandedDockHeight]
  );
  const toggleLeftRail = useCallback(() => {
    playUiSound('panel', uiPrefs.audioEnabled);
    setLayout((p) => ({
      ...p,
      focusMode: false,
      leftRailOpen: !p.leftRailOpen,
      aiRailOpen: isTablet && !p.leftRailOpen ? false : p.aiRailOpen,
    }));
  }, [isTablet, uiPrefs.audioEnabled]);
  const toggleBottomDock = useCallback(() => {
    playUiSound('panel', uiPrefs.audioEnabled);
    setLayout((p) => ({
      ...p,
      focusMode: false,
      bottomDockOpen: !p.bottomDockOpen,
      bottomDockMinimized: false,
      bottomDockHeight: Math.max(defaultExpandedDockHeight, p.bottomDockHeight),
    }));
  }, [defaultExpandedDockHeight, uiPrefs.audioEnabled]);
  const toggleAiRail = useCallback(() => {
    playUiSound('panel', uiPrefs.audioEnabled);
    setLayout((p) => ({
      ...p,
      focusMode: false,
      aiRailOpen: !p.aiRailOpen,
      leftRailOpen: isTablet && !p.aiRailOpen ? false : p.leftRailOpen,
    }));
  }, [isTablet, uiPrefs.audioEnabled]);
  const toggleFocusMode = useCallback(() => {
    playUiSound('panel', uiPrefs.audioEnabled);
    setLayout((p) => ({ ...p, focusMode: !p.focusMode }));
  }, [uiPrefs.audioEnabled]);
  const switchActiveLanguage = useCallback(
    (lang: SupportedLanguageId) => {
      if (workspace.activeFile) workspace.updateFileLanguage(workspace.activeFile.id, lang);
    },
    [workspace]
  );
  const openAiAction = useCallback(
    (fn: () => Promise<void>) => {
      setLayout((p) => ({
        ...p,
        focusMode: false,
        aiRailOpen: true,
        leftRailOpen: isTablet ? false : p.leftRailOpen,
        mobileTab: 'ai',
      }));
      void fn();
    },
    [isTablet]
  );

  const handleRun = useCallback(() => {
    playUiSound('run', uiPrefs.audioEnabled);
    const lang = workspace.activeFile?.language;
    openDockTab(lang === 'sql' ? 'sql' : lang === 'html' ? 'preview' : 'console');
    void workspace
      .saveAllDirty()
      .catch(() => {
        // Run with in-memory content even if disk auto-save fails transiently
      })
      .finally(() => {
        void compiler.runActiveFile();
      });
  }, [compiler, openDockTab, uiPrefs.audioEnabled, workspace]);

  const handleStepDebug = useCallback(() => {
    setDebugEntryFileId(workspace.activeFile?.id ?? null);
    openDockTab('step');
    void dbg.startDebug(compiler.batchStdin || undefined);
  }, [compiler.batchStdin, dbg, openDockTab, workspace.activeFile?.id]);

  const handleCreateNewTab = useCallback(() => {
    const used = new Set(
      workspace.files.flatMap((f) => [f.name.toLowerCase(), normalizeRelPath(f.path).toLowerCase()])
    );
    let idx = 1;
    while (used.has(`untitled_${idx}.cpp`)) {
      idx += 1;
    }
    const nextName = `untitled_${idx}.cpp`;
    const initialContent = readNewFileBoilerplateEnabled()
      ? getDefaultNewFileBoilerplate(nextName)
      : '';
    void workspace.createFile(nextName, initialContent);
  }, [workspace]);

  const handleCreateFromTemplate = useCallback(
    async (template: StarterTemplate) => {
      const uniqueName = resolveUniqueFileName(template.fileName, workspace.files, false);
      await workspace.createFile(uniqueName, template.code, template.language);
      if (template.stdin !== undefined) {
        compiler.setBatchStdin(template.stdin);
      }
      if (template.dialect) {
        compiler.setPseudocodeDialect(template.dialect);
      }
      if (isMobile) setLayout((p) => ({ ...p, mobileTab: 'code' }));
      toast.success(`Created ${uniqueName} from "${template.title}"`);
    },
    [compiler, isMobile, workspace]
  );

  const handleReplaceActiveWithTemplate = useCallback(
    (template: StarterTemplate) => {
      const active = workspace.activeFile;
      if (!active) return;
      workspace.updateFileContent(active.id, template.code);
      if (active.language !== template.language) {
        workspace.updateFileLanguage(active.id, template.language);
      }
      if (template.stdin !== undefined) {
        compiler.setBatchStdin(template.stdin);
      }
      if (template.dialect) {
        compiler.setPseudocodeDialect(template.dialect);
      }
      if (isMobile) setLayout((p) => ({ ...p, mobileTab: 'code' }));
      toast.success(`Loaded "${template.title}" into ${active.name}`);
    },
    [compiler, isMobile, workspace]
  );

  const handleQuickCopyShareLink = useCallback(async () => {
    const active = workspace.activeFile;
    if (!active) {
      toast.error('No active file to share.');
      return;
    }
    const baseUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}${window.location.search}`
        : 'https://cpp-ai-studio.local/';
    try {
      const res = await buildShareUrl(baseUrl, {
        name: active.name,
        language: active.language,
        code: active.content,
        ...(compiler.batchStdin.length > 0 ? { stdin: compiler.batchStdin } : {}),
      });
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(res.url);
        toast.success(`Copied shareable link for ${active.name} (${res.urlLength} chars)`);
      } else {
        setTemplatesShareModalTab('share');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to copy shareable link.');
      setTemplatesShareModalTab('share');
    }
  }, [compiler.batchStdin, workspace.activeFile]);

  const handleJumpToLocation = useCallback(
    (line: number, column = 1, fileName?: string) => {
      if (fileName) {
        const target = findBestMatchingFile(fileName, workspace.files);
        if (target && target.id !== workspace.activeFileId) workspace.selectFile(target.id);
      }
      const nextNonce = Math.max(Date.now(), jumpNonceRef.current + 1);
      jumpNonceRef.current = nextNonce;
      setJumpTarget({ fileName, line, column, nonce: nextNonce });
      if (isMobile) setLayout((p) => ({ ...p, mobileTab: 'code' }));
    },
    [isMobile, workspace]
  );

  const handlePreviewPatch = useCallback(
    async (messageId: string, patch: ProposedPatch) => {
      const target =
        workspace.files.find((f) => f.name === patch.fileName || f.path === patch.fileName) ??
        workspace.activeFile;
      if (!target) return;
      if (target.id !== workspace.activeFileId) workspace.selectFile(target.id);
      const res = await applySearchReplacePatch(target.content, {
        baseHash: patch.baseHash,
        searchBlock: patch.searchBlock,
        replaceBlock: patch.replaceBlock,
      });
      if (!res.success || res.updatedContent === undefined) {
        toast.error(res.error || 'Patch no longer applies cleanly to current file.');
        return;
      }
      setDiffPreview({
        messageId,
        patch,
        originalContent: target.content,
        modifiedContent: res.updatedContent,
      });
      if (isMobile) setLayout((p) => ({ ...p, mobileTab: 'code' }));
    },
    [isMobile, workspace]
  );

  const handleResizeDock = useCallback((deltaY: number) => {
    const maxH = Math.max(220, Math.round((centerColumnRef.current?.clientHeight ?? 700) * 0.75));
    setLayout((prev) => {
      const next = Math.min(
        maxH,
        Math.max(34, (prev.bottomDockMinimized ? 34 : prev.bottomDockHeight) - deltaY)
      );
      if (next < 72) {
        return { ...prev, bottomDockOpen: true, bottomDockMinimized: true, bottomDockHeight: 34 };
      }
      return { ...prev, bottomDockOpen: true, bottomDockMinimized: false, bottomDockHeight: next };
    });
  }, []);
  const handleResizeDockEnd = useCallback(
    () =>
      setLayout((prev) =>
        !prev.bottomDockMinimized && prev.bottomDockHeight < 120
          ? { ...prev, bottomDockHeight: 120 }
          : prev
      ),
    []
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const consume = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if ((mod && key === 'k') || e.key === 'F1') {
        consume();
        setPaletteQuery((q) => (q === null ? '' : null));
      } else if (mod && e.shiftKey && key === 'l') {
        consume();
        setPaletteQuery('language ');
      } else if (mod && e.key === 'Enter') {
        consume();
        handleRun();
      } else if (mod && e.shiftKey && key === 'd') {
        consume();
        handleStepDebug();
      } else if (mod && key === 'b') {
        consume();
        toggleLeftRail();
      } else if (mod && key === 'j') {
        consume();
        toggleBottomDock();
      } else if (mod && e.shiftKey && key === 'a') {
        consume();
        toggleAiRail();
      } else if (mod && key === '\\') {
        consume();
        toggleFocusMode();
      } else if (mod && key === 's') {
        consume();
        if (workspace.activeFileId) {
          void workspace.saveFile(workspace.activeFileId).then(() => toast.success('Saved'));
        }
      } else if (mod && e.key === ',') {
        consume();
        openSettingsOnTab();
      } else if (e.key === 'F8' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const allDiags: Array<{ line: number; column: number; fileName?: string }> = [
          ...compiler.diagnostics.map((d) => ({
            line: d.line,
            column: d.column,
            fileName: d.fileName,
          })),
          ...compiler.foreignDiagnostics.map((f) => ({
            line: f.line,
            column: f.column,
            fileName: workspace.activeFile?.path || workspace.activeFile?.name,
          })),
        ];
        if (allDiags.length > 0) {
          consume();
          diagStepIdxRef.current =
            (diagStepIdxRef.current + (e.shiftKey ? allDiags.length - 1 : 1)) % allDiags.length;
          const targetDiag = allDiags[diagStepIdxRef.current];
          handleJumpToLocation(targetDiag.line, targetDiag.column, targetDiag.fileName);
        }
      } else if (
        e.key === 'Escape' &&
        paletteQuery === null &&
        !settingsOpen &&
        !syncPanelOpen &&
        !exportOpen &&
        templatesShareModalTab === null &&
        !importOpen &&
        !authModalOpen &&
        !announceModalOpen &&
        !syncMergeModalOpen &&
        !whatsNewModalOpen
      ) {
        if (ai.isStreaming) ai.stopStream();
        else if (layout.focusMode) setLayout((p) => ({ ...p, focusMode: false }));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    ai,
    announceModalOpen,
    authModalOpen,
    compiler.diagnostics,
    compiler.foreignDiagnostics,
    exportOpen,
    handleJumpToLocation,
    handleRun,
    handleStepDebug,
    importOpen,
    layout.focusMode,
    openSettingsOnTab,
    paletteQuery,
    settingsOpen,
    syncMergeModalOpen,
    syncPanelOpen,
    templatesShareModalTab,
    toggleAiRail,
    toggleBottomDock,
    toggleFocusMode,
    toggleLeftRail,
    whatsNewModalOpen,
    workspace,
  ]);

  const handleShellDragEnter = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (importOpen) return;
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (!types.includes('Files') && !types.includes('text/uri-list')) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDragOverShell(true);
    },
    [importOpen]
  );

  const handleShellDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (importOpen) return;
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (!types.includes('Files') && !types.includes('text/uri-list')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    [importOpen]
  );

  const handleShellDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    const types = Array.from(e.dataTransfer?.types ?? []);
    if (!types.includes('Files') && !types.includes('text/uri-list')) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragOverShell(false);
  }, []);

  const handleShellDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      dragDepthRef.current = 0;
      setIsDragOverShell(false);
      if (importOpen) return;

      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0) {
        e.preventDefault();
        openImportModal({ files });
        return;
      }

      const uriList = e.dataTransfer?.getData('text/uri-list') || '';
      const plain = e.dataTransfer?.getData('text/plain') || '';
      const driveUrl = extractDriveUrlFromText(uriList) ?? extractDriveUrlFromText(plain);
      if (driveUrl) {
        e.preventDefault();
        openImportModal({ driveUrl });
      }
    },
    [importOpen, openImportModal]
  );

  const isDebugActive =
    dbg.status === 'paused' || dbg.status === 'running' || dbg.status === 'waiting_stdin';
  const activeDebugLine = useMemo(() => {
    if (!isDebugActive || !dbg.currentSnapshot || !workspace.activeFile) return null;
    const snapFile = dbg.currentSnapshot.fileName;
    if (snapFile) {
      const matched = findBestMatchingFile(snapFile, workspace.files);
      if (matched) return matched.id === workspace.activeFile.id ? dbg.currentSnapshot.line : null;
      return normalizeRelPath(snapFile) ===
        normalizeRelPath(workspace.activeFile.path || workspace.activeFile.name)
        ? dbg.currentSnapshot.line
        : null;
    }
    if (debugEntryFileId) {
      return workspace.activeFile.id === debugEntryFileId ? dbg.currentSnapshot.line : null;
    }
    return dbg.currentSnapshot.line;
  }, [
    dbg.currentSnapshot,
    debugEntryFileId,
    isDebugActive,
    workspace.activeFile,
    workspace.files,
  ]);
  const errorCount = compiler.diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = compiler.diagnostics.filter((d) => d.severity !== 'error').length;

  let effectiveLeftRailWidth = layout.leftRailWidth;
  let effectiveAiRailWidth = layout.aiRailWidth;
  if (!isMobile && !isTablet && !layout.focusMode && layout.leftRailOpen && layout.aiRailOpen) {
    const chromeAllowance = 56;
    const maxCombined = Math.max(460, viewportWidth - MIN_DESKTOP_EDITOR_WIDTH - chromeAllowance);
    const combined = effectiveLeftRailWidth + effectiveAiRailWidth;
    if (combined > maxCombined) {
      const scale = maxCombined / combined;
      effectiveLeftRailWidth = Math.max(180, Math.floor(effectiveLeftRailWidth * scale));
      effectiveAiRailWidth = Math.max(280, Math.floor(effectiveAiRailWidth * scale));
    }
  }

  const fileRailNode = (
    <FileRail
      files={workspace.files}
      activeFileId={workspace.activeFileId}
      storageMode={workspace.storageMode}
      diskAvailable={workspace.diskAvailable}
      onChangeStorageMode={workspace.setStorageMode}
      onCreateFile={async (n, content) => {
        await workspace.createFile(n, content);
      }}
      onRenameFile={workspace.renameFile}
      onDeleteFile={workspace.deleteFile}
      onImportFiles={workspace.importFiles}
      onOpenTemplates={() => setTemplatesShareModalTab('templates')}
      onOpenImport={() => openImportModal()}
      onOpenExport={() => setExportOpen(true)}
      onSelectFile={(id) => {
        workspace.selectFile(id);
        if (isTablet) setLayout((p) => ({ ...p, leftRailOpen: false }));
      }}
      onCloseMobile={() => setLayout((p) => ({ ...p, mobileTab: 'code' }))}
    />
  );
  const handleGenerateTestsWithAi = useCallback(() => {
    openAiAction(() => ai.sendMessage('/tests'));
  }, [ai, openAiAction]);

  const handleSendFailingTestsToAutoFix = useCallback(
    (failures: FailingTestCasePayload[]) => {
      if (failures.length === 0) return;
      const first = failures[0];
      const summary = failures
        .map(
          (f, idx) =>
            `Case ${idx + 1} (${f.testCase.name}):\nstdin:\n${f.testCase.stdin || '(empty)'}\nexpected:\n${f.testCase.expectedStdout}\nactual:\n${f.result.actualStdout}${f.result.stderr ? `\nstderr:\n${f.result.stderr}` : ''}`
        )
        .join('\n\n');
      openAiAction(() =>
        ai.runAgentRepair({
          userGoal: `Fix ${workspace.activeFile?.name ?? 'the active file'} so these ${failures.length} failing test case(s) pass:\n\n${summary}`,
          stdin: first.testCase.stdin.length > 0 ? first.testCase.stdin : undefined,
          expectedOutput: first.testCase.expectedStdout,
        })
      );
    },
    [ai, openAiAction, workspace.activeFile?.name]
  );

  const handleAskSocraticTutorAboutTests = useCallback(
    (failures: FailingTestCasePayload[]) => {
      if (failures.length === 0) return;
      ai.updateSettings({ agentMode: 'socratic_tutor' });
      const summary = failures
        .map(
          (f, idx) =>
            `### Failing Case ${idx + 1}: ${f.testCase.name}\n- stdin: \`${JSON.stringify(f.testCase.stdin)}\`\n- expected stdout: \`${JSON.stringify(f.testCase.expectedStdout)}\`\n- actual stdout: \`${JSON.stringify(f.result.actualStdout)}\`${f.result.stderr ? `\n- stderr: \`${f.result.stderr.slice(0, 400)}\`` : ''}`
        )
        .join('\n\n');
      openAiAction(() =>
        ai.sendMessage(
          `My code failed ${failures.length} test case(s). Guide me with Socratic hints so I can discover the bug myself:\n\n${summary}`,
          { includeFile: true, includeDiagnostics: true }
        )
      );
    },
    [ai, openAiAction]
  );

  const aiRailNode = (
    <AiRail
      ai={ai}
      activeFile={workspace.activeFile}
      activeFileHash={activeFileHash}
      selection={selection}
      diagnosticCount={compiler.diagnostics.length + compiler.foreignDiagnostics.length}
      terminalOutput={terminalOutput}
      capabilities={capabilities}
      onRefreshCapabilities={() => void refreshCapabilities(true)}
      onOpenAiSettings={() => openSettingsOnTab('ai')}
      onJumpToLine={(line) => handleJumpToLocation(line, 1)}
      onImportTestCases={handleImportTestCases}
      onPreviewPatch={handlePreviewPatch}
      onInsertSnippet={(code) => {
        editorRef.current?.insertAtCursor(code);
        if (isMobile) setLayout((p) => ({ ...p, mobileTab: 'code' }));
      }}
      onCollapseRail={() => setLayout((p) => ({ ...p, aiRailOpen: false }))}
      isMobile={isMobile}
    />
  );
  const dockNode = (
    <BottomDock
      activeTab={layout.activeDockTab}
      onSelectTab={openDockTab}
      isMinimized={!isMobile && layout.bottomDockMinimized}
      onToggleMinimize={() =>
        setLayout((p) => ({
          ...p,
          bottomDockMinimized: !p.bottomDockMinimized,
          bottomDockHeight: Math.max(240, p.bottomDockHeight),
        }))
      }
      onExpandMax={() =>
        setLayout((p) => ({
          ...p,
          bottomDockOpen: true,
          bottomDockMinimized: false,
          bottomDockHeight: Math.round((centerColumnRef.current?.clientHeight ?? 700) * 0.68),
        }))
      }
      onHideDock={() => setLayout((p) => ({ ...p, bottomDockOpen: false }))}
      onHeaderDragDelta={handleResizeDock}
      onHeaderDragEnd={handleResizeDockEnd}
      activeLanguage={workspace.activeFile?.language ?? 'cpp'}
      activeCode={workspace.activeFile?.content ?? ''}
      activeFile={workspace.activeFile}
      files={workspace.files}
      cppStandard={compiler.cppStandard}
      cppOptimization={compiler.cppOptimization}
      cppSanitizer={compiler.cppSanitizer}
      warningsAsErrors={compiler.warningsAsErrors}
      buildMode={compiler.buildMode}
      pseudocodeDialect={compiler.pseudocodeDialect}
      testCases={testCases}
      testResults={testResults}
      onChangeTestCases={handleChangeTestCases}
      onChangeTestResults={setTestResults}
      onGenerateTestsWithAi={handleGenerateTestsWithAi}
      onSendFailingTestsToAutoFix={handleSendFailingTestsToAutoFix}
      onAskSocraticTutorAboutTests={handleAskSocraticTutorAboutTests}
      compilerStatus={compiler.status}
      stdout={compiler.stdout}
      stderr={compiler.stderr}
      exitCode={compiler.exitCode}
      executionTimeMs={compiler.executionTimeMs}
      diagnostics={compiler.diagnostics}
      foreignDiagnostics={compiler.foreignDiagnostics}
      sqlResults={compiler.sqlResults}
      assembly={compiler.assembly}
      waitingForStdin={compiler.waitingForStdin}
      batchStdin={compiler.batchStdin}
      onChangeBatchStdin={compiler.setBatchStdin}
      onSendInteractiveStdin={compiler.sendInteractiveStdin}
      onClearOutput={compiler.clearOutput}
      onFetchAssembly={compiler.fetchAssembly}
      debuggerState={dbg}
      onStartDebug={handleStepDebug}
      capabilities={capabilities}
      capabilitiesResolved={capabilitiesResolved}
      onJumpToLocation={handleJumpToLocation}
      onSwitchLanguage={switchActiveLanguage}
      onConvertWithAi={(from, to) => openAiAction(() => ai.triggerConvertWithAi(from, to))}
      onFixWithAi={(diag: CompilerDiagnostic) => openAiAction(() => ai.triggerFixWithAi(diag))}
      onAskAiExplain={(errText: string) => openAiAction(() => ai.triggerExplainError(errText))}
      highlightedSourceLine={highlightedSourceLine}
      onHoverSourceLine={setHighlightedSourceLine}
      isMobile={isMobile}
    />
  );
  const serverGeminiUnlocked =
    Boolean(capabilities?.aiServerKeysConfigured?.gemini) &&
    !(capabilities?.adminKeyLock?.required && !capabilities?.adminKeyLock?.unlocked);
  const editorNode = (
    <CodeEditor
      ref={editorRef}
      files={workspace.files}
      openTabIds={workspace.openTabIds}
      activeFile={workspace.activeFile}
      monacoTheme={monacoTheme}
      fontSize={fontSize}
      diagnostics={compiler.diagnostics}
      foreignDiagnostics={compiler.foreignDiagnostics}
      geminiModel={capabilities?.aiDefaults?.geminiWatchdogModel ?? DEFAULT_GEMINI_FAST_MODEL}
      serverHasGeminiKey={serverGeminiUnlocked}
      useServerEnvKey={serverGeminiUnlocked && ai.settings.keySource !== 'vault'}
      onAdminKeyLocked={() => handleAdminKeyLockChange({ required: true, unlocked: false })}
      activeDebugLine={activeDebugLine}
      highlightedSourceLine={highlightedSourceLine}
      breakpoints={dbg.breakpoints}
      jumpTarget={jumpTarget}
      diffPreview={diffPreview}
      onSelectTab={workspace.selectFile}
      onCloseTab={workspace.closeTab}
      onCreateNewTab={handleCreateNewTab}
      onChangeContent={workspace.updateFileContent}
      onCursorChange={(line, sel) => {
        setCursorLine(line);
        setSelection(sel);
      }}
      onToggleBreakpoint={dbg.toggleBreakpoint}
      onSwitchLanguage={switchActiveLanguage}
      onConvertWithAi={(from, to) => openAiAction(() => ai.triggerConvertWithAi(from, to))}
      onAcceptDiffPreview={(mId, pId) => {
        void ai.acceptPatch(mId, pId);
        setDiffPreview(null);
      }}
      onRejectDiffPreview={(mId, pId) => {
        ai.rejectPatch(mId, pId);
        setDiffPreview(null);
      }}
      onCloseDiffPreview={() => setDiffPreview(null)}
    />
  );

  return (
    <div
      role="application"
      data-testid="workbench-shell"
      onDragEnter={handleShellDragEnter}
      onDragOver={handleShellDragOver}
      onDragLeave={handleShellDragLeave}
      onDrop={handleShellDrop}
      className="v3-ambient-shell relative flex h-dvh-screen w-full flex-col overflow-hidden text-[var(--text-primary)] lg:gap-1.5 lg:p-1.5 xl:gap-2 xl:p-2"
    >
      <Toaster theme={theme} position="bottom-right" />
      {isDragOverShell && (
        <div
          data-testid="global-drop-overlay"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center border-2 border-dashed border-[var(--accent)] p-6"
          style={{ backgroundColor: 'color-mix(in srgb, var(--bg-shell) 82%, transparent)' }}
        >
          <div className="flex flex-col items-center gap-2 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-6 py-5 text-center shadow-overlay">
            <ScanLine className="h-6 w-6 text-[var(--accent)]" />
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Drop file, screenshot, or Google Drive link
            </div>
            <div className="text-xs text-[var(--text-secondary)]">
              Extracts C++ code for review before adding to your workspace
            </div>
          </div>
        </div>
      )}
      <TopBar
        activeFileName={workspace.activeFile?.name ?? 'untitled'}
        activeLanguage={workspace.activeFile?.language ?? 'cpp'}
        onChangeLanguage={switchActiveLanguage}
        cppStandard={compiler.cppStandard}
        onChangeCppStandard={compiler.setCppStandard}
        pseudocodeDialect={compiler.pseudocodeDialect}
        onChangePseudocodeDialect={compiler.setPseudocodeDialect}
        buildMode={compiler.buildMode}
        onChangeBuildMode={compiler.setBuildMode}
        showBuildModeToggle={cppFileCount >= 2}
        compilerStatus={compiler.status}
        onRun={handleRun}
        onStop={compiler.stopExecution}
        onStepDebug={handleStepDebug}
        capabilities={capabilities}
        capabilitiesResolved={capabilitiesResolved}
        storageMode={workspace.storageMode}
        errorCount={errorCount}
        warningCount={warningCount}
        foreignCount={compiler.foreignDiagnostics.length}
        onClickProblems={() => openDockTab('problems')}
        leftRailOpen={layout.leftRailOpen}
        onToggleLeftRail={toggleLeftRail}
        rightRailOpen={layout.aiRailOpen}
        onToggleRightRail={toggleAiRail}
        focusMode={layout.focusMode}
        onToggleFocusMode={toggleFocusMode}
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenTemplates={() => setTemplatesShareModalTab('templates')}
        onOpenShare={() => setTemplatesShareModalTab('share')}
        onOpenImport={() => openImportModal()}
        onOpenExport={() => setExportOpen(true)}
        onOpenForum={() => setForumOpen(true)}
        onOpenSettings={() => openSettingsOnTab()}
        onOpenCommandPalette={() => setPaletteQuery('')}
        authUser={auth.user}
        onOpenAuth={auth.configured ? () => setAuthModalOpen(true) : undefined}
        onSignOut={auth.configured ? handleSignOut : undefined}
        onOpenAccountSettings={() => openSettingsOnTab('account')}
        pendingSecurityAlertCount={deviceSecurity.pendingAlerts.length}
        canAnnounce={announcements.enabled && announcements.canAnnounce}
        hasActiveAnnouncement={announcements.count > 0}
        maintenanceEnabled={announcements.enabled && announcements.maintenance.enabled}
        onOpenAnnounce={() => setAnnounceModalOpen(true)}
        audioEnabled={uiPrefs.audioEnabled}
        onToggleAudio={() => {
          const next = !uiPrefs.audioEnabled;
          uiPrefs.setAudioEnabled(next);
          if (next) playUiSound('tap', true);
        }}
        solidMode={uiPrefs.solidMode}
        onToggleSolidMode={() => {
          uiPrefs.toggleSolidMode();
          playUiSound('tap', uiPrefs.audioEnabled);
        }}
        lastRunPulse={lastRunPulse}
        syncPanelOpen={syncPanelOpen}
        onToggleSyncPanel={() => setSyncPanelOpen((v) => !v)}
        syncStatus={
          !cloudSync.configured || !auth.user
            ? 'offline'
            : cloudSync.syncError
              ? 'error'
              : cloudSync.syncing
                ? 'syncing'
                : cloudSync.lastSyncedAt
                  ? 'synced'
                  : 'idle'
        }
        syncModifiedCount={
          (cloudSync.fileOverview ?? []).filter(
            (item) => item.status === 'modified' || item.status === 'local-only'
          ).length
        }
      />
      {deviceSecurity.preferences.inAppLoginAlerts && deviceSecurity.pendingAlerts.length > 0 && (
        <SecurityAlertBanner
          alerts={deviceSecurity.pendingAlerts}
          busy={deviceSecurity.busy}
          onRevoke={async (alert) => {
            try {
              await deviceSecurity.revokeDevice(alert.deviceId, alert.sessionId, alert.id);
              toast.success(`Signed out ${alert.deviceLabel}`);
            } catch {
              toast.error(`Failed to sign out ${alert.deviceLabel}`);
            }
          }}
          onApprove={async (alert) => {
            try {
              await deviceSecurity.approveDevice(alert.deviceId, alert.sessionId, alert.id);
              toast.success(`Marked ${alert.deviceLabel} as trusted`);
            } catch {
              toast.error(`Failed to trust ${alert.deviceLabel}`);
            }
          }}
          onOpenAccountSettings={() => openSettingsOnTab('account')}
        />
      )}
      {announcements.enabled && announcements.visibleAnnouncements.length > 0 && (
        <AnnouncementBannerStack
          announcements={announcements.visibleAnnouncements}
          onDismiss={announcements.dismissAnnouncement}
        />
      )}
      {isMobile ? (
        <main className="relative z-10 min-h-0 flex-1 overflow-hidden">
          {layout.mobileTab === 'code' && editorNode}
          {layout.mobileTab === 'console' && dockNode}
          {layout.mobileTab === 'ai' && aiRailNode}
          {layout.mobileTab === 'files' && fileRailNode}
        </main>
      ) : (
        <main className="relative z-10 flex min-h-0 flex-1 overflow-hidden lg:gap-0.5">
          {!isTablet && layout.leftRailOpen && !layout.focusMode && (
            <>
              <div
                style={{ width: effectiveLeftRailWidth }}
                className="v3-enter-left h-full shrink-0 overflow-hidden lg:rounded-[10px]"
              >
                {fileRailNode}
              </div>
              <ResizableSplitter
                direction="horizontal"
                ariaLabel="Resize File Rail"
                testId="left-rail-splitter"
                className="lg:bg-transparent"
                onResizeDelta={(dx) =>
                  setLayout((p) =>
                    p.leftRailWidth + dx < 90
                      ? { ...p, leftRailOpen: false }
                      : { ...p, leftRailWidth: Math.min(380, Math.max(180, p.leftRailWidth + dx)) }
                  )
                }
                onReset={() => setLayout((p) => ({ ...p, leftRailWidth: 240 }))}
              />
            </>
          )}
          <div ref={centerColumnRef} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:gap-0.5">
            <div className="v3-enter-editor min-h-0 flex-1 overflow-hidden bg-[var(--bg-editor)] lg:rounded-[10px] lg:border lg:border-[var(--border-subtle)]">
              {editorNode}
            </div>
            {layout.bottomDockOpen && !layout.focusMode && (
              <>
                {!layout.bottomDockMinimized && (
                  <ResizableSplitter
                    direction="vertical"
                    ariaLabel="Resize Inspection Dock"
                    testId="bottom-dock-splitter"
                    className="lg:bg-transparent"
                    onResizeDelta={handleResizeDock}
                    onResizeEnd={handleResizeDockEnd}
                    onReset={() =>
                      setLayout((p) => ({ ...p, bottomDockMinimized: false, bottomDockHeight: 240 }))
                    }
                  />
                )}
                <div
                  style={
                    layout.bottomDockMinimized
                      ? { height: 40 }
                      : { height: layout.bottomDockHeight, maxHeight: isTablet ? '55%' : '75%' }
                  }
                  className={`v3-enter-dock shrink-0 overflow-hidden border-t border-[var(--border-subtle)] lg:rounded-[10px] lg:border-t-0 ${
                    layout.bottomDockMinimized ? 'lg:mt-1' : ''
                  }`}
                >
                  {dockNode}
                </div>
              </>
            )}
          </div>
          {!isTablet && layout.aiRailOpen && !layout.focusMode && (
            <>
              <ResizableSplitter
                direction="horizontal"
                ariaLabel="Resize AI Rail"
                testId="right-rail-splitter"
                className="lg:bg-transparent"
                onResizeDelta={(dx) =>
                  setLayout((p) =>
                    p.aiRailWidth - dx < 120
                      ? { ...p, aiRailOpen: false }
                      : { ...p, aiRailWidth: Math.min(520, Math.max(280, p.aiRailWidth - dx)) }
                  )
                }
                onReset={() => setLayout((p) => ({ ...p, aiRailWidth: 340 }))}
              />
              <div
                style={{ width: effectiveAiRailWidth }}
                className="v3-enter-right h-full shrink-0 overflow-hidden lg:rounded-[10px]"
              >
                {aiRailNode}
              </div>
            </>
          )}
          {isTablet && !layout.focusMode && (layout.leftRailOpen || layout.aiRailOpen) && (
            <div className="absolute inset-0 z-40 flex">
              <button
                type="button"
                aria-label="Close drawer"
                tabIndex={-1}
                className="absolute inset-0 cursor-default border-0 p-0"
                style={{ backgroundColor: 'color-mix(in srgb, var(--bg-shell) 68%, transparent)' }}
                onClick={() => setLayout((p) => ({ ...p, leftRailOpen: false, aiRailOpen: false }))}
              />
              {layout.leftRailOpen && (
                <div className="relative z-10 h-full w-[280px] max-w-[82vw] border-r border-[var(--border-strong)] shadow-overlay">
                  {fileRailNode}
                </div>
              )}
              {layout.aiRailOpen && (
                <div className="relative z-10 ml-auto h-full w-[360px] max-w-[88vw] border-l border-[var(--border-strong)] shadow-overlay">
                  {aiRailNode}
                </div>
              )}
            </div>
          )}
        </main>
      )}
      <MobileNav
        activeTab={layout.mobileTab}
        onSelectTab={(tab: MobileNavTab) =>
          setLayout((p) =>
            tab === 'console'
              ? {
                  ...p,
                  mobileTab: tab,
                  activeDockTab: 'console',
                  bottomDockOpen: true,
                  bottomDockMinimized: false,
                }
              : { ...p, mobileTab: tab }
          )
        }
        problemCount={errorCount + warningCount}
        foreignCount={compiler.foreignDiagnostics.length}
        isRunning={
          compiler.status === 'compiling' ||
          compiler.status === 'running' ||
          compiler.status === 'waiting_stdin'
        }
        isAiStreaming={ai.isStreaming}
      />
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            onClose={() => {
              setSettingsOpen(false);
              setSettingsInitialTab(undefined);
            }}
            initialTab={settingsInitialTab}
            theme={theme}
            onSetTheme={setTheme}
            fontSize={fontSize}
            onSetFontSize={setFontSize}
            storageMode={workspace.storageMode}
            diskAvailable={workspace.diskAvailable}
            onSetStorageMode={workspace.setStorageMode}
            aiSettings={ai.settings}
            onUpdateAiSettings={ai.updateSettings}
            cppStandard={compiler.cppStandard}
            onSetCppStandard={compiler.setCppStandard}
            cppOptimization={compiler.cppOptimization}
            onSetCppOptimization={compiler.setCppOptimization}
            cppSanitizer={compiler.cppSanitizer}
            onSetCppSanitizer={compiler.setCppSanitizer}
            warningsAsErrors={compiler.warningsAsErrors}
            onSetWarningsAsErrors={compiler.setWarningsAsErrors}
            buildMode={compiler.buildMode}
            onSetBuildMode={compiler.setBuildMode}
            pseudocodeDialect={compiler.pseudocodeDialect}
            onSetPseudocodeDialect={compiler.setPseudocodeDialect}
            capabilities={capabilities}
            onRefreshCapabilities={() => void refreshCapabilities(true)}
            adminKeyLock={ai.adminKeyLock}
            onUnlockAdminKey={ai.unlockAdminKey}
            onLockAdminKey={ai.lockAdminKey}
            cloudSync={cloudSync}
            authUserEmail={auth.user?.email ?? null}
            authUser={auth.user}
            authConfigured={auth.configured}
            onOpenAuth={
              auth.configured
                ? () => {
                    setSettingsOpen(false);
                    setAuthModalOpen(true);
                  }
                : undefined
            }
            onSignOut={auth.configured ? handleSignOut : undefined}
            onUpdateDisplayName={auth.updateDisplayName}
            onResetPassword={auth.resetPassword}
            deviceSecurity={deviceSecurity}
            localFiles={workspace.files}
            onRestoreWorkspaceFiles={workspace.applySyncedFiles}
            hasUnreadUpdates={hasUnreadUpdates}
            onMarkUpdatesSeen={markUpdatesSeen}
            onOpenWhatsNew={openWhatsNew}
            solidMode={uiPrefs.solidMode}
            onSetSolidMode={uiPrefs.setSolidMode}
            reducedMotion={uiPrefs.reducedMotion}
            onSetReducedMotion={uiPrefs.setReducedMotion}
            audioEnabled={uiPrefs.audioEnabled}
            onSetAudioEnabled={uiPrefs.setAudioEnabled}
            deepCheck={uiPrefs.deepCheck}
            onSetDeepCheck={uiPrefs.setDeepCheck}
            strictMode={uiPrefs.strictMode}
            onSetStrictMode={uiPrefs.setStrictMode}
            onPreviewLogin={
              announcements.canAnnounce
                ? () => {
                    setSettingsOpen(false);
                    setLoginPreviewOpen(true);
                  }
                : undefined
            }
            onOpenSyncPanel={() => {
              setSettingsOpen(false);
              setSyncPanelOpen(true);
            }}
          />
        </Suspense>
      )}
      <SyncSidePanel
        open={syncPanelOpen}
        onClose={() => setSyncPanelOpen(false)}
        cloudSync={cloudSync}
        localFiles={workspace.files}
        authUserEmail={auth.user?.email ?? null}
        onOpenFullSettings={() => {
          setSyncPanelOpen(false);
          openSettingsOnTab('sync');
        }}
      />
      {exportOpen && (
        <Suspense fallback={null}>
          <ExportModal
            open={exportOpen}
            onClose={() => setExportOpen(false)}
            activeFile={workspace.activeFile}
            allFiles={workspace.files}
            compilerOutput={{
              stdout: compiler.stdout,
              stderr: compiler.stderr,
              exitCode: compiler.exitCode,
            }}
          />
        </Suspense>
      )}
      {importOpen && (
        <Suspense fallback={null}>
          <ImportFileModal
            open={importOpen}
            initialFiles={importInitialFiles}
            initialImageBlob={importInitialImageBlob}
            initialDriveUrl={importInitialDriveUrl}
            onClose={closeImportModal}
            onInsertFiles={workspace.importFiles}
            onCheckSyntax={handleCheckImportedSyntax}
          />
        </Suspense>
      )}
      {templatesShareModalTab !== null && (
        <Suspense fallback={null}>
          <TemplatesAndShareModal
            open
            initialTab={templatesShareModalTab}
            onClose={() => setTemplatesShareModalTab(null)}
            activeFile={workspace.activeFile}
            batchStdin={compiler.batchStdin}
            onCreateFromTemplate={handleCreateFromTemplate}
            onReplaceActiveWithTemplate={handleReplaceActiveWithTemplate}
          />
        </Suspense>
      )}
      <AuthModal
        open={authModalOpen || loginPreviewOpen}
        gateMode={false}
        onClose={() => {
          setAuthModalOpen(false);
          setLoginPreviewOpen(false);
        }}
        configured={auth.configured}
        isNative={auth.isNative}
        loading={auth.loading}
        error={auth.error}
        user={loginPreviewOpen ? null : auth.user}
        rememberMe={auth.rememberMe}
        onChangeRememberMe={auth.setRememberMe}
        onSignIn={auth.signIn}
        onSignUp={auth.signUp}
        onSignInGoogle={auth.signInGoogle}
        onResetPassword={auth.resetPassword}
        onResendVerification={auth.resendVerification}
        onRefreshVerification={auth.refreshVerification}
        onSignOut={handleSignOut}
        onClearError={auth.clearError}
        notice={revokedNotice ?? deviceSecurity.revokedNotice}
        onDismissNotice={() => {
          onRevokedNoticeChange(null);
          deviceSecurity.clearRevokedNotice();
        }}
        announcementBanner={undefined}
      />
      {AnnouncementComposerModal &&
        announcements.enabled &&
        announcements.canAnnounce &&
        announceModalOpen && (
        <Suspense fallback={null}>
          <AnnouncementComposerModal
            open={announceModalOpen}
            onClose={() => setAnnounceModalOpen(false)}
            activeAnnouncements={announcements.announcements}
            busy={announcements.busy}
            error={announcements.error}
            onClearError={announcements.clearError}
            maintenance={announcements.maintenance}
            maintenanceBusy={announcements.maintenanceBusy}
            maintenancePersistedCloud={announcements.maintenancePersistedCloud}
            onToggleMaintenance={async (nextEnabled, msg) => {
              try {
                const res = await announcements.setMaintenanceMode(nextEnabled, msg);
                if (nextEnabled) {
                  toast.success(
                    res.persisted?.cloud
                      ? 'Maintenance mode ON (saved to Backblaze B2).'
                      : 'Maintenance mode ON.'
                  );
                } else {
                  toast.success('Maintenance mode OFF — site is open to everyone.');
                }
              } catch (err) {
                toast.error(
                  err instanceof Error ? err.message : 'Failed to update maintenance mode.'
                );
                throw err;
              }
            }}
            onSend={async (draft) => {
              try {
                await announcements.sendAnnouncement(draft);
                toast.success('Announcement broadcasted to live web users.');
              } catch (err) {
                toast.error(err instanceof Error ? err.message : 'Failed to send announcement.');
                throw err;
              }
            }}
            onRemoveActive={async (id) => {
              try {
                await announcements.removeAnnouncement(id);
                toast.success('Announcement removed.');
              } catch (err) {
                toast.error(err instanceof Error ? err.message : 'Failed to remove announcement.');
                throw err;
              }
            }}
            onClearAll={async () => {
              try {
                await announcements.clearAllAnnouncements();
                toast.success('All announcements cleared.');
              } catch (err) {
                toast.error(err instanceof Error ? err.message : 'Failed to clear announcements.');
                throw err;
              }
            }}
          />
        </Suspense>
      )}
      <SyncMergePromptModal
        open={syncMergeModalOpen}
        currentDeviceLabel={cloudSync.device?.label ?? 'This Device'}
        currentFileCount={workspace.files.length}
        otherDevices={cloudSync.otherDevices}
        busy={cloudSync.syncing}
        onMerge={() => void cloudSync.answerMergePrompt('merge')}
        onKeepSeparate={() => void cloudSync.answerMergePrompt('separate')}
      />
      {whatsNewModalOpen && (
        <Suspense fallback={null}>
          <WhatsNewModal
            open={whatsNewModalOpen}
            onDismiss={() => {
              setWhatsNewForcedOpen(false);
              markUpdatesSeen();
            }}
            onViewAll={() => {
              setWhatsNewForcedOpen(false);
              markUpdatesSeen();
              openSettingsOnTab('news');
            }}
          />
        </Suspense>
      )}
      {forumOpen && (
        <Suspense fallback={null}>
          <ForumModal
            open={forumOpen}
            onClose={() => setForumOpen(false)}
            activeFile={workspace.activeFile}
            displayName={auth.user?.displayName ?? null}
            onOpenSnippet={(fileName, language, code) => {
              const validLang = SUPPORTED_LANGUAGES.some((l) => l.id === language)
                ? (language as SupportedLanguageId)
                : detectLanguageFromFilename(fileName);
              const existingNames = new Set(workspace.files.map((f) => f.name.toLowerCase()));
              let targetName = fileName;
              if (existingNames.has(targetName.toLowerCase())) {
                const dotIdx = fileName.lastIndexOf('.');
                const stem = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
                const ext = dotIdx > 0 ? fileName.slice(dotIdx) : '';
                let suffix = 2;
                while (existingNames.has(`${stem}_${suffix}${ext}`.toLowerCase())) {
                  suffix += 1;
                }
                targetName = `${stem}_${suffix}${ext}`;
              }
              void workspace
                .createFile(targetName, code, validLang)
                .then(() => {
                  if (isMobile) setLayout((p) => ({ ...p, mobileTab: 'code' }));
                  toast.success(`Opened ${targetName} in IDE.`);
                })
                .catch((err) => {
                  toast.error(
                    err instanceof Error ? err.message : 'Unable to open snippet in IDE.'
                  );
                });
            }}
            onOpenAuth={auth.configured ? () => setAuthModalOpen(true) : undefined}
            onToast={(kind, msg) => {
              if (kind === 'success') toast.success(msg);
              else toast.error(msg);
            }}
          />
        </Suspense>
      )}
      <CommandPalette
        open={paletteQuery !== null}
        initialQuery={paletteQuery ?? ''}
        onClose={() => setPaletteQuery(null)}
        files={workspace.files}
        onSelectFile={workspace.selectFile}
        onSelectLanguage={switchActiveLanguage}
        onSelectCppStandard={compiler.setCppStandard}
        onSelectDialect={compiler.setPseudocodeDialect}
        onRun={handleRun}
        onStepDebug={handleStepDebug}
        onFetchAssembly={() => {
          openDockTab('assembly');
          void compiler.fetchAssembly('O0');
        }}
        onToggleLeftRail={toggleLeftRail}
        onToggleBottomDock={toggleBottomDock}
        onToggleRightRail={toggleAiRail}
        onToggleFocusMode={toggleFocusMode}
        theme={theme}
        onToggleTheme={toggleTheme}
        onCopyShareLink={() => void handleQuickCopyShareLink()}
        onOpenTemplates={() => setTemplatesShareModalTab('templates')}
        onOpenImport={() => openImportModal()}
        onOpenExport={() => setExportOpen(true)}
        onOpenForum={() => setForumOpen(true)}
        onOpenSettings={() => openSettingsOnTab()}
      />
    </div>
  );
};
