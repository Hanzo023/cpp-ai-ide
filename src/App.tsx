import type React from 'react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Code2, ScanLine } from 'lucide-react';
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
import {
  FloatingAiPanel,
  clampFloatingGeometry,
  type AiPanelMode,
  type FloatingAiPanelGeometry,
} from '@/components/ai/FloatingAiPanel';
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
import type {
  ForumComposerDraft,
  ForumSaveToLabNotePayload,
} from '@/components/forum/ForumModal';
import { ExportToLabModal } from '@/components/lab/ExportToLabModal';
import {
  type DiscussLabTarget,
  ResearchLabHome,
} from '@/components/lab/ResearchLabHome';
import {
  LabNoteToolbar,
  applyMarkdownFormat,
  type LabNoteFormatAction,
} from '@/components/reader/LabNoteToolbar';
import type { ReaderSelectionPayload } from '@/components/reader/DocumentReaderPane';
import type { ForumCategory, ForumThreadSummary } from '@shared/forum';
import { useAiAssistant } from '@/hooks/useAiAssistant';
import { isEligibleOwnerCandidate, useAnnouncements, type UseAnnouncementsResult } from '@/hooks/useAnnouncements';
import { useAuth, type UseAuthResult } from '@/hooks/useAuth';
import { useCloudSync } from '@/hooks/useCloudSync';
import { useCompiler } from '@/hooks/useCompiler';
import { useDebugger } from '@/hooks/useDebugger';
import { useDeviceSecurity } from '@/hooks/useDeviceSecurity';
import { useDocumentVault } from '@/hooks/useDocumentVault';
import { useResearchLab } from '@/hooks/useResearchLab';
import { useTheme } from '@/hooks/useTheme';
import { useUiPreferences } from '@/hooks/useUiPreferences';
import { clearAllDirtyDraftsSync, useWorkspace } from '@/hooks/useWorkspace';
import { checkSyntax, fetchCapabilities } from '@/services/apiClient';
import { fetchForumThreads } from '@/services/forumClient';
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
const ForumMarkdown = lazy(() =>
  import('@/components/forum/ForumMarkdown').then((m) => ({ default: m.ForumMarkdown }))
);
const DocumentReaderPane = lazy(() => import('@/components/reader/DocumentReaderPane'));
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

function lineColToCharOffset(content: string, lineNumber: number, column: number): number {
  const lines = content.split('\n');
  const clampedLine = Math.max(1, Math.min(lineNumber, lines.length));
  let offset = 0;
  for (let i = 0; i < clampedLine - 1; i += 1) {
    offset += lines[i].length + 1;
  }
  const lineText = lines[clampedLine - 1] ?? '';
  const clampedCol = Math.max(0, Math.min(column - 1, lineText.length));
  return offset + clampedCol;
}

function isPdfDropFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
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
  const isVerifiedSession = Boolean(auth.user?.emailVerified);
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
  const [appMode, setAppMode] = useState<'lab' | 'code'>(() => {
    try {
      const saved =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem('cpp_studio_last_app_mode_v1')
          : null;
      return saved === 'code' ? 'code' : 'lab';
    } catch {
      return 'lab';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('cpp_studio_last_app_mode_v1', appMode);
    } catch {
      // Ignore storage write failures
    }
  }, [appMode]);
  const [aiPanelMode, setAiPanelMode] = useState<AiPanelMode>(() => {
    try {
      const raw = localStorage.getItem('cpp_studio_ai_panel_v2');
      if (raw) {
        const parsed = JSON.parse(raw) as { mode?: AiPanelMode };
        if (parsed.mode === 'floating' || parsed.mode === 'minimized' || parsed.mode === 'docked') {
          return parsed.mode;
        }
      }
    } catch {
      // Ignore storage read failures
    }
    return 'docked';
  });
  const [floatingAiGeo, setFloatingAiGeo] = useState<FloatingAiPanelGeometry>(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const h = typeof window !== 'undefined' ? window.innerHeight : 900;
    const fallback: FloatingAiPanelGeometry = {
      width: 396,
      height: Math.min(600, Math.max(400, h - 120)),
      x: Math.max(16, w - 416),
      y: Math.max(64, h - Math.min(600, Math.max(400, h - 120)) - 20),
    };
    try {
      const raw = localStorage.getItem('cpp_studio_ai_panel_v2');
      if (raw) {
        const parsed = JSON.parse(raw) as { geo?: Partial<FloatingAiPanelGeometry> };
        if (
          parsed.geo &&
          typeof parsed.geo.x === 'number' &&
          typeof parsed.geo.y === 'number' &&
          typeof parsed.geo.width === 'number' &&
          typeof parsed.geo.height === 'number'
        ) {
          return clampFloatingGeometry(parsed.geo as FloatingAiPanelGeometry, w, h);
        }
      }
    } catch {
      // Ignore storage read failures
    }
    return fallback;
  });
  useEffect(() => {
    try {
      localStorage.setItem(
        'cpp_studio_ai_panel_v2',
        JSON.stringify({ mode: aiPanelMode, geo: floatingAiGeo })
      );
    } catch {
      // Ignore quota errors
    }
  }, [aiPanelMode, floatingAiGeo]);
  const lastUnminimizedAiModeRef = useRef<'docked' | 'floating'>(
    aiPanelMode === 'floating' ? 'floating' : 'docked'
  );
  useEffect(() => {
    if (aiPanelMode === 'docked' || aiPanelMode === 'floating') {
      lastUnminimizedAiModeRef.current = aiPanelMode;
    }
  }, [aiPanelMode]);
  const [exportToLabOpen, setExportToLabOpen] = useState(false);
  const [recentForumThreads, setRecentForumThreads] = useState<ForumThreadSummary[]>([]);
  const [loadingForumThreads, setLoadingForumThreads] = useState(false);
  const [templatesShareModalTab, setTemplatesShareModalTab] = useState<TemplatesShareTab | null>(
    null
  );
  const [forumOpen, setForumOpen] = useState(false);
  const [forumComposerDraft, setForumComposerDraft] = useState<ForumComposerDraft | null>(null);
  const [activeDocPage, setActiveDocPage] = useState(1);
  const [readerViewMode, setReaderViewMode] = useState<'split' | 'expanded'>('split');
  const [readerPaneWidth, setReaderPaneWidth] = useState(440);
  const [jumpToPageTarget, setJumpToPageTarget] = useState<{ page: number; nonce: number } | null>(
    null
  );
  const [narrowCodeView, setNarrowCodeView] = useState<'code' | 'reader'>('code');
  const [mdPreviewMode, setMdPreviewMode] = useState(false);
  const [summarizingDocId, setSummarizingDocId] = useState<string | null>(null);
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
  const docJumpNonceRef = useRef(0);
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
  const docVault = useDocumentVault({
    diskAvailable: Boolean(
      capabilities?.documentVault?.available && capabilities.documentVault.mode === 'disk'
    ),
    activeUid: authUid,
  });
  const researchLab = useResearchLab({
    activeUid: authUid,
    documents: docVault.documents,
    files: workspace.files,
    onUpdateDocumentFolder: docVault.updateDocumentFolder,
  });
  const linkedLabFolder = useMemo(() => {
    const filePath = workspace.activeFile?.path || workspace.activeFile?.name || '';
    if (!filePath) return null;
    const origin = researchLab.getLinkedFolderForFile(filePath);
    return origin ? { folderId: origin.folderId, folderName: origin.folderName } : null;
  }, [researchLab, workspace.activeFile?.name, workspace.activeFile?.path]);

  // Lightweight recent discussions feed for Research Lab Home
  const prevForumOpenRef = useRef(forumOpen);
  const refreshRecentForumThreads = useCallback(
    async (signal?: AbortSignal) => {
      setLoadingForumThreads(true);
      try {
        const res = await fetchForumThreads({
          category: 'all',
          sort: 'recent',
          search: '',
          displayName: auth.user?.displayName ?? null,
          signal,
        });
        if (!signal?.aborted) {
          setRecentForumThreads(res.threads.slice(0, 6));
        }
      } catch {
        // Non-fatal when offline or forum API unavailable
      } finally {
        if (!signal?.aborted) {
          setLoadingForumThreads(false);
        }
      }
    },
    [auth.user?.displayName]
  );

  useEffect(() => {
    if (appMode !== 'lab') return;
    const controller = new AbortController();
    void refreshRecentForumThreads(controller.signal);
    return () => controller.abort();
  }, [appMode, refreshRecentForumThreads]);

  useEffect(() => {
    const wasOpen = prevForumOpenRef.current;
    prevForumOpenRef.current = forumOpen;
    if (wasOpen && !forumOpen && appMode === 'lab') {
      void refreshRecentForumThreads();
    }
  }, [appMode, forumOpen, refreshRecentForumThreads]);
  const activeDoc = useMemo(
    () => docVault.documents.find((d) => d.id === docVault.activeDocId) ?? null,
    [docVault.activeDocId, docVault.documents]
  );
  const activeDocIndex = activeDoc ? docVault.indexesById[activeDoc.id] ?? null : null;
  const documentIndexesList = useMemo(
    () => Object.values(docVault.indexesById),
    [docVault.indexesById]
  );
  const activeDocumentForAi = useMemo(
    () =>
      activeDoc
        ? {
            docId: activeDoc.id,
            title: activeDoc.name,
            currentPage: activeDocPage,
          }
        : null,
    [activeDoc, activeDocPage]
  );

  // Reset narrow view & pending page jumps when closing reader
  useEffect(() => {
    if (!activeDoc) {
      setNarrowCodeView('code');
      setJumpToPageTarget(null);
    }
  }, [activeDoc]);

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
        setAppMode('code');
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
    appMode,
    onAdminKeyLockChange: handleAdminKeyLockChange,
    updateFileContent: workspace.updateFileContent,
    applyEditorPatch,
    documentIndexes: documentIndexesList,
    activeDocument: activeDocumentForAi,
    onSaveCachedDocumentSummary: (docId, summary) => {
      void docVault.saveCachedSummary(docId, summary);
    },
  });

  useEffect(() => {
    if (!ai.isStreaming && summarizingDocId !== null) {
      setSummarizingDocId(null);
    }
  }, [ai.isStreaming, summarizingDocId]);

  const activeFileIdForTests = workspace.activeFile?.id;
  const activeFilePathForTests = workspace.activeFile?.path;
  const activeFileNameForTests = workspace.activeFile?.name;
  const activeTestFileKey = useMemo(
    () =>
      buildTestCaseFileKey(
        activeFileIdForTests || activeFilePathForTests || activeFileNameForTests
          ? {
              id: activeFileIdForTests,
              path: activeFilePathForTests,
              name: activeFileNameForTests,
            }
          : null
      ),
    [activeFileIdForTests, activeFileNameForTests, activeFilePathForTests]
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
    setLayout((p) => {
      const nextOpen =
        isMobile && appMode === 'lab'
          ? !(p.aiRailOpen && p.mobileTab === 'ai')
          : isMobile
            ? p.mobileTab !== 'ai'
            : !p.aiRailOpen;
      return {
        ...p,
        focusMode: false,
        aiRailOpen: nextOpen,
        leftRailOpen: isTablet && nextOpen ? false : p.leftRailOpen,
        mobileTab: isMobile ? (nextOpen ? 'ai' : 'code') : p.mobileTab,
      };
    });
  }, [appMode, isMobile, isTablet, uiPrefs.audioEnabled]);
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

  const handleOpenDocument = useCallback(
    (docId: string, options?: { split?: boolean }) => {
      docVault.openDocument(docId);
      const savedPage = docVault.indexesById[docId]?.lastPage ?? 1;
      setActiveDocPage(savedPage);
      if (isMobile || isTablet) {
        setNarrowCodeView('reader');
        setLayout((p) => ({
          ...p,
          focusMode: false,
          mobileTab: 'code',
          leftRailOpen: false,
        }));
        return;
      }
      setReaderViewMode(options?.split === false ? 'expanded' : 'split');
      if (viewportWidth < 1440) {
        setLayout((p) => ({ ...p, focusMode: false, leftRailOpen: false }));
      }
    },
    [docVault, isMobile, isTablet, viewportWidth]
  );

  const handleUploadDocumentAndOpen = useCallback(
    async (file: File) => {
      const saved = await docVault.uploadDocument(file);
      handleOpenDocument(saved.id, { split: true });
      toast.success(`Saved ${saved.name} to Documents.`);
    },
    [docVault, handleOpenDocument]
  );

  const handleSaveToDocumentVaultFromImport = useCallback(
    async (file: File) => {
      const saved = await docVault.uploadDocument(file);
      handleOpenDocument(saved.id, { split: true });
      closeImportModal();
      toast.success(`Saved ${saved.name} to Documents.`);
    },
    [closeImportModal, docVault, handleOpenDocument]
  );

  const handleJumpToDocumentPage = useCallback(
    (docIdOrTitle: string | null, page: number) => {
      const normalized = docIdOrTitle?.trim().toLowerCase() ?? '';
      const target =
        (normalized
          ? docVault.documents.find(
              (d) =>
                d.id.toLowerCase() === normalized ||
                d.name.toLowerCase() === normalized ||
                d.name.toLowerCase().includes(normalized)
            )
          : undefined) ??
        activeDoc ??
        (ai.pinnedDocIds[0]
          ? docVault.documents.find((d) => d.id === ai.pinnedDocIds[0])
          : undefined) ??
        docVault.documents[0] ??
        null;

      if (!target) {
        toast.info('No matching document is open in Documents vault.');
        return;
      }
      handleOpenDocument(target.id, { split: true });
      const safePage = Math.max(1, Math.floor(page));
      setActiveDocPage(safePage);
      const nextNonce = Math.max(Date.now(), docJumpNonceRef.current + 1);
      docJumpNonceRef.current = nextNonce;
      setJumpToPageTarget({ page: safePage, nonce: nextNonce });
    },
    [activeDoc, ai.pinnedDocIds, docVault.documents, handleOpenDocument]
  );

  const handleOpenSnippetInIde = useCallback(
    (
      fileName: string,
      language: string,
      code: string,
      folderOrigin?: { folderId: string; folderName: string }
    ) => {
      const validLang = SUPPORTED_LANGUAGES.some((l) => l.id === language)
        ? (language as SupportedLanguageId)
        : detectLanguageFromFilename(fileName);
      const targetName = resolveUniqueFileName(fileName, workspace.files, false);
      void workspace
        .createFile(targetName, code, validLang)
        .then((created) => {
          if (folderOrigin?.folderId) {
            researchLab.assignCodeToFolder(created.path || created.name, folderOrigin.folderId);
          }
          setAppMode('code');
          if (isMobile || isTablet) {
            setNarrowCodeView('code');
            setLayout((p) => ({ ...p, mobileTab: 'code' }));
          }
          toast.success(`Opened ${targetName} in Code Studio.`);
        })
        .catch((err) => {
          toast.error(err instanceof Error ? err.message : 'Unable to open snippet in IDE.');
        });
    },
    [isMobile, isTablet, researchLab, workspace]
  );

  const handleUploadLabDocument = useCallback(
    async (file: File, folderId?: string) => {
      const saved = await docVault.uploadDocument(file, folderId);
      toast.success(`Uploaded ${saved.name} to Research Lab.`);
      return saved;
    },
    [docVault]
  );

  const handleDeleteLabDocument = useCallback(
    async (docId: string) => {
      await docVault.deleteDocument(docId);
      toast.success('Removed document from Research Lab.');
    },
    [docVault]
  );

  const handleCreateLabNote = useCallback(
    async (folderId?: string, initialTitle?: string) => {
      const targetFolderId = folderId ?? researchLab.folders[0]?.id ?? 'lab-general';
      const baseTitle = initialTitle?.trim() || 'Lab Note';
      const slug =
        baseTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'lab-note';
      const uniqueName = resolveUniqueFileName(`${slug}.md`, workspace.files, false);
      const heading = uniqueName
        .replace(/\.md$/i, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
      const created = await workspace.createFile(
        uniqueName,
        `# ${heading}\n\n`,
        'markdown'
      );
      researchLab.assignNoteToFolder(created.path || created.name, targetFolderId);
      if (!researchLab.activeFolderId) {
        researchLab.setActiveFolderId(targetFolderId);
      }
      toast.success(`Created ${created.name}.`);
      return created;
    },
    [researchLab, workspace]
  );

  const handleUpdateLabNoteContent = useCallback(
    (fileIdOrPath: string, content: string) => {
      const target =
        workspace.files.find(
          (f) =>
            f.id === fileIdOrPath ||
            normalizeRelPath(f.path || f.name) === normalizeRelPath(fileIdOrPath)
        ) ?? null;
      if (target) {
        workspace.updateFileContent(target.id, content);
      }
    },
    [workspace]
  );

  const handleOpenCodeFileInStudio = useCallback(
    (fileIdOrPath: string, folderOrigin?: { folderId: string; folderName: string }) => {
      const target =
        workspace.files.find(
          (f) =>
            f.id === fileIdOrPath ||
            normalizeRelPath(f.path || f.name) === normalizeRelPath(fileIdOrPath)
        ) ?? null;
      if (target) {
        workspace.selectFile(target.id);
        if (folderOrigin?.folderId && target.language !== 'markdown') {
          const existingLink = researchLab.getLinkedFolderForFile(target.path || target.name);
          if (!existingLink) {
            researchLab.assignCodeToFolder(target.path || target.name, folderOrigin.folderId);
          }
        }
      }
      setAppMode('code');
      if (isMobile || isTablet) {
        setNarrowCodeView('code');
        setLayout((p) => ({ ...p, mobileTab: 'code' }));
      }
    },
    [isMobile, isTablet, researchLab, workspace]
  );

  const handleOpenDocInCodeSplit = useCallback(
    (docId: string) => {
      setAppMode('code');
      handleOpenDocument(docId, { split: true });
    },
    [handleOpenDocument]
  );

  const handleDiscussLabTarget = useCallback((target: DiscussLabTarget) => {
    setForumComposerDraft({
      category: target.category ?? 'study-notes',
      title: target.title,
      body: target.body,
      tags: target.tags ?? ['study-notes'],
      snippet: target.snippet ?? null,
      nonce: Date.now(),
    });
    setForumOpen(true);
  }, []);

  const handleOpenForumFromLab = useCallback(
    (options?: { threadId?: string; openComposer?: boolean; category?: ForumCategory }) => {
      if (options?.openComposer) {
        setForumComposerDraft({
          category: options.category ?? 'study-notes',
          title: '',
          body: '',
          tags: ['study-notes'],
          snippet: null,
          nonce: Date.now(),
        });
      } else {
        setForumComposerDraft(null);
      }
      setForumOpen(true);
    },
    []
  );

  const handleConfirmExportToLab = useCallback(
    async (payload: {
      folderId: string;
      exportFileName: string;
      includeOutputNote: boolean;
      noteText: string;
    }) => {
      const active = workspace.activeFile;
      const sourceCode = active?.content ?? '';
      const sourceLang = active?.language ?? detectLanguageFromFilename(payload.exportFileName);
      const cleanedName = payload.exportFileName.trim() || active?.name || 'solution.cpp';

      let targetPath: string;
      const matchingExisting = workspace.files.find(
        (f) =>
          f.name.toLowerCase() === cleanedName.toLowerCase() ||
          normalizeRelPath(f.path).toLowerCase() === normalizeRelPath(cleanedName).toLowerCase()
      );

      if (active && active.name.toLowerCase() === cleanedName.toLowerCase()) {
        targetPath = active.path || active.name;
      } else if (matchingExisting) {
        workspace.updateFileContent(matchingExisting.id, sourceCode);
        targetPath = matchingExisting.path || matchingExisting.name;
      } else {
        const created = await workspace.createFile(cleanedName, sourceCode, sourceLang);
        targetPath = created.path || created.name;
      }

      researchLab.assignCodeToFolder(targetPath, payload.folderId);

      if (payload.includeOutputNote) {
        const stem = cleanedName.replace(/\.[^.]+$/, '') || 'solution';
        const noteName = `${stem}_notes.md`;
        const noteSections = [
          `# ${stem} — Lab Notes`,
          payload.noteText ? payload.noteText : '',
          `## Source (\`${cleanedName}\`)\n\`\`\`${sourceLang}\n${sourceCode}\n\`\`\``,
          terminalOutput.trim()
            ? `## Compiler & Run Output\n\`\`\`text\n${terminalOutput.trim()}\n\`\`\``
            : '',
        ]
          .filter(Boolean)
          .join('\n\n');

        const existingNote = workspace.files.find(
          (f) => f.name.toLowerCase() === noteName.toLowerCase()
        );
        let notePath: string;
        if (existingNote) {
          workspace.updateFileContent(existingNote.id, `${noteSections}\n`);
          notePath = existingNote.path || existingNote.name;
        } else {
          const createdNote = await workspace.createFile(
            noteName,
            `${noteSections}\n`,
            'markdown'
          );
          notePath = createdNote.path || createdNote.name;
        }
        researchLab.assignNoteToFolder(notePath, payload.folderId);
      }

      const folderName =
        researchLab.folders.find((f) => f.id === payload.folderId)?.name ?? 'Research Lab';
      toast.success(`Saved ${cleanedName} to ${folderName}`, {
        action: {
          label: 'Open in Research Lab',
          onClick: () => {
            researchLab.setActiveFolderId(payload.folderId);
            setAppMode('lab');
          },
        },
      });
    },
    [researchLab, terminalOutput, workspace]
  );

  const appendToLabNote = useCallback(
    async (markdownBlock: string, successToast: string) => {
      const trimmed = markdownBlock.trim();
      if (!trimmed) return;
      const active = workspace.activeFile;
      if (active?.language === 'markdown') {
        const sep = active.content.trim().length > 0 ? '\n\n' : '';
        workspace.updateFileContent(active.id, `${active.content}${sep}${trimmed}\n`);
        toast.success(successToast);
        return;
      }

      const existingLabNotes = workspace.files.find(
        (f) => f.name.toLowerCase() === 'lab-notes.md'
      );
      if (existingLabNotes) {
        const sep = existingLabNotes.content.trim().length > 0 ? '\n\n' : '';
        workspace.updateFileContent(
          existingLabNotes.id,
          `${existingLabNotes.content}${sep}${trimmed}\n`
        );
        toast.success(successToast);
        return;
      }

      try {
        await workspace.createFile('lab-notes.md', `# Lab Notes\n\n${trimmed}\n`, 'markdown');
        toast.success(successToast);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to save to lab-notes.md.');
      }
    },
    [workspace]
  );

  const handleQuoteToNote = useCallback(
    (payload: ReaderSelectionPayload) => {
      const quoted = payload.text
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join('\n');
      const block = `${quoted}\n> — *${payload.docTitle}, p.${payload.page}*`;
      void appendToLabNote(
        block,
        `Quoted from ${payload.docTitle} (p.${payload.page}) to Lab Notes.`
      );
    },
    [appendToLabNote]
  );

  const handleDiscussSelection = useCallback(
    (payload: ReaderSelectionPayload) => {
      const quoted = payload.text
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join('\n');
      const activeCodeFile =
        workspace.activeFile && workspace.activeFile.language !== 'markdown'
          ? workspace.activeFile
          : null;
      setForumComposerDraft({
        category: 'study-notes',
        title: `Question on ${payload.docTitle} (p.${payload.page})`,
        body: `${quoted}\n> — *${payload.docTitle}, p.${payload.page}*\n\n`,
        tags: ['study-notes'],
        snippet: activeCodeFile
          ? {
              fileName: activeCodeFile.name,
              language: activeCodeFile.language,
              code: activeCodeFile.content.slice(0, 6000),
            }
          : null,
        nonce: Date.now(),
      });
      setForumOpen(true);
    },
    [workspace.activeFile]
  );

  const handleSaveForumPostToLabNote = useCallback(
    (payload: ForumSaveToLabNotePayload) => {
      void appendToLabNote(payload.markdown, `Saved "${payload.title}" to Lab Notes.`);
    },
    [appendToLabNote]
  );

  const handleLabNoteFormat = useCallback(
    (action: LabNoteFormatAction) => {
      const active = workspace.activeFile;
      if (active?.language !== 'markdown') return;
      const startOffset = selection
        ? lineColToCharOffset(active.content, selection.startLine, selection.startColumn)
        : lineColToCharOffset(active.content, cursorLine, 1);
      const endOffset = selection
        ? lineColToCharOffset(active.content, selection.endLine, selection.endColumn)
        : startOffset;
      const formatted = applyMarkdownFormat(active.content, startOffset, endOffset, action);
      workspace.updateFileContent(active.id, formatted.nextContent);
    },
    [cursorLine, selection, workspace]
  );

  const handleDiscussActiveNote = useCallback(() => {
    const active = workspace.activeFile;
    if (!active) return;
    setForumComposerDraft({
      category: 'study-notes',
      title: active.name.replace(/\.md$/i, ''),
      body: active.content.slice(0, 12000),
      tags: ['study-notes'],
      snippet: null,
      nonce: Date.now(),
    });
    setForumOpen(true);
  }, [workspace.activeFile]);

  const handleExportActiveMarkdown = useCallback(() => {
    const active = workspace.activeFile;
    if (!active) return;
    const downloadName = active.name.toLowerCase().endsWith('.md')
      ? active.name
      : `${active.name}.md`;
    const blob = new Blob([active.content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = downloadName;
    anchor.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${downloadName}.`);
  }, [workspace.activeFile]);

  const handleSummarizeDocumentWithAi = useCallback(
    (docId: string) => {
      setSummarizingDocId(docId);
      openAiAction(() =>
        ai.sendMessage('/summarize', {
          extraDocIds: [docId],
          cacheSummaryForDocId: docId,
        })
      );
    },
    [ai, openAiAction]
  );

  const handleAskAiAboutSelection = useCallback(
    (action: 'explain' | 'check_code', payload: ReaderSelectionPayload) => {
      openAiAction(() =>
        ai.askAboutDocumentSelection(action, {
          docId: payload.docId,
          title: payload.docTitle,
          page: payload.page,
          text: payload.text,
        })
      );
    },
    [ai, openAiAction]
  );

  const handleRun = useCallback(() => {
    setAppMode('code');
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
    setAppMode('code');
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
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === '1' || e.code === 'Digit1')) {
        consume();
        setAppMode('lab');
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === '2' || e.code === 'Digit2')) {
        consume();
        setAppMode('code');
      } else if (mod && !e.shiftKey && key === 'j' && !isMobile && !isTablet) {
        consume();
        setAiPanelMode((prev) => {
          if (prev === 'minimized') {
            setLayout((lp) => ({ ...lp, focusMode: false, aiRailOpen: true }));
            return lastUnminimizedAiModeRef.current;
          }
          return 'minimized';
        });
      } else if ((mod && key === 'k') || e.key === 'F1') {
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
        !exportToLabOpen &&
        !forumOpen &&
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
    exportToLabOpen,
    forumOpen,
    handleJumpToLocation,
    handleRun,
    handleStepDebug,
    importOpen,
    isMobile,
    isTablet,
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
      if (importOpen || appMode === 'lab') return;
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (!types.includes('Files') && !types.includes('text/uri-list')) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDragOverShell(true);
    },
    [appMode, importOpen]
  );

  const handleShellDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (importOpen || appMode === 'lab') return;
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (!types.includes('Files') && !types.includes('text/uri-list')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    [appMode, importOpen]
  );

  const handleShellDragLeave = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (appMode === 'lab') return;
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (!types.includes('Files') && !types.includes('text/uri-list')) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDragOverShell(false);
    },
    [appMode]
  );

  const handleShellDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      dragDepthRef.current = 0;
      setIsDragOverShell(false);
      if (importOpen || appMode === 'lab') return;

      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0) {
        e.preventDefault();
        const pdfFiles = files.filter(isPdfDropFile);
        const nonPdfFiles = files.filter((file) => !isPdfDropFile(file));
        if (pdfFiles.length > 0) {
          void (async () => {
            let firstSavedId: string | null = null;
            for (const pdf of pdfFiles) {
              try {
                const saved = await docVault.uploadDocument(pdf);
                if (!firstSavedId) firstSavedId = saved.id;
              } catch (err) {
                toast.error(
                  err instanceof Error ? err.message : `Failed to save ${pdf.name} to Documents.`
                );
              }
            }
            if (firstSavedId) {
              handleOpenDocument(firstSavedId, { split: true });
              toast.success(
                pdfFiles.length === 1
                  ? `Opened ${pdfFiles[0].name} in Split Reader.`
                  : `Saved ${pdfFiles.length} PDFs to Documents.`
              );
            }
          })();
        }
        if (nonPdfFiles.length > 0) {
          openImportModal({ files: nonPdfFiles });
        }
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
    [appMode, docVault, handleOpenDocument, importOpen, openImportModal]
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

  const isAiDockedDesktop =
    !isMobile && !isTablet && !layout.focusMode && layout.aiRailOpen && aiPanelMode === 'docked';
  let effectiveLeftRailWidth = layout.leftRailWidth;
  let effectiveAiRailWidth = layout.aiRailWidth;
  if (!isMobile && !isTablet && !layout.focusMode && layout.leftRailOpen && isAiDockedDesktop) {
    const chromeAllowance = 56;
    const maxCombined = Math.max(460, viewportWidth - MIN_DESKTOP_EDITOR_WIDTH - chromeAllowance);
    const combined = effectiveLeftRailWidth + effectiveAiRailWidth;
    if (combined > maxCombined) {
      const scale = maxCombined / combined;
      effectiveLeftRailWidth = Math.max(180, Math.floor(effectiveLeftRailWidth * scale));
      effectiveAiRailWidth = Math.max(280, Math.floor(effectiveAiRailWidth * scale));
    }
  }

  const leftOccupiedDesktop = !isMobile && !isTablet && !layout.focusMode && layout.leftRailOpen
    ? effectiveLeftRailWidth
    : 0;
  const aiOccupiedDesktop = isAiDockedDesktop ? effectiveAiRailWidth : 0;
  const desktopCenterAvailable = Math.max(
    MIN_DESKTOP_EDITOR_WIDTH,
    viewportWidth - leftOccupiedDesktop - aiOccupiedDesktop - 48
  );
  const maxReaderSplitWidth = Math.max(240, desktopCenterAvailable - MIN_DESKTOP_EDITOR_WIDTH - 12);
  const effectiveReaderPaneWidth = Math.min(maxReaderSplitWidth, Math.max(240, readerPaneWidth));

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
      onOpenImport={() => openImportModal()}
      onOpenExport={() => setExportOpen(true)}
      onSelectFile={(id) => {
        workspace.selectFile(id);
        if (isMobile || isTablet) setNarrowCodeView('code');
        if (isTablet) setLayout((p) => ({ ...p, leftRailOpen: false }));
      }}
      onCloseMobile={() => setLayout((p) => ({ ...p, mobileTab: 'code' }))}
      documents={docVault.documents}
      activeDocumentId={docVault.activeDocId}
      pinnedDocIds={ai.pinnedDocIds}
      indexingDocIds={docVault.indexingIds}
      documentTotalBytes={docVault.totalBytes}
      documentMaxBytes={docVault.maxBytes}
      onOpenDocument={handleOpenDocument}
      onUploadDocument={handleUploadDocumentAndOpen}
      onDeleteDocument={docVault.deleteDocument}
      onTogglePinDocument={(docId) => void ai.togglePinDocument(docId)}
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
      appMode={appMode}
      availableDocuments={docVault.documents}
      activeDocument={activeDocumentForAi}
      onJumpToDocumentPage={handleJumpToDocumentPage}
      panelMode={!isMobile && !isTablet && aiPanelMode === 'floating' ? 'floating' : 'docked'}
      onFloatPanel={
        !isMobile && !isTablet
          ? () => {
              setFloatingAiGeo((prev) =>
                clampFloatingGeometry(prev, window.innerWidth, window.innerHeight)
              );
              setAiPanelMode('floating');
            }
          : undefined
      }
      onMinimizePanel={!isMobile && !isTablet ? () => setAiPanelMode('minimized') : undefined}
    />
  );

  const researchLabHomeNode = (
    <ResearchLabHome
      folders={researchLab.foldersWithStats}
      activeFolderStats={researchLab.activeFolderStats}
      documents={docVault.documents}
      indexesById={docVault.indexesById}
      loadDocumentBytes={docVault.getDocumentBytes}
      loadDocumentBlobUrl={docVault.getDocumentBlobUrl}
      workspaceFiles={workspace.files}
      recentForumThreads={recentForumThreads}
      loadingForumThreads={loadingForumThreads}
      pinnedDocIds={ai.pinnedDocIds}
      indexingDocIds={docVault.indexingIds}
      summarizingDocId={ai.isStreaming ? summarizingDocId : null}
      getLinkedFolderForFile={researchLab.getLinkedFolderForFile}
      onSelectFolder={researchLab.setActiveFolderId}
      onCreateFolder={researchLab.createFolder}
      onRenameFolder={researchLab.renameFolder}
      onDeleteFolder={researchLab.deleteFolder}
      onUploadDocument={handleUploadLabDocument}
      onDeleteDocument={handleDeleteLabDocument}
      onCreateNote={handleCreateLabNote}
      onUpdateNoteContent={handleUpdateLabNoteContent}
      onOpenCodeInStudio={handleOpenCodeFileInStudio}
      onOpenDocInCodeSplit={handleOpenDocInCodeSplit}
      onImportSnippetToStudio={handleOpenSnippetInIde}
      onOpenForum={handleOpenForumFromLab}
      onDiscussFolderOrNote={handleDiscussLabTarget}
      onAskAiSelection={handleAskAiAboutSelection}
      onSummarizeDocument={handleSummarizeDocumentWithAi}
      onQuoteToNote={handleQuoteToNote}
      onRunPageOcr={docVault.runPageOcr}
      onDocumentPageChange={(docId, page) => {
        setActiveDocPage(page);
        void docVault.updateLastPage(docId, page);
      }}
      onTogglePinDocument={(docId) => void ai.togglePinDocument(docId)}
      onOpenCommandPalette={() => setPaletteQuery('')}
      onSwitchToCodeStudio={() => setAppMode('code')}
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
  const serverGeminiUnlocked = Boolean(capabilities?.aiServerKeysConfigured?.gemini);
  const isActiveMarkdown = workspace.activeFile?.language === 'markdown';
  const showMdPreview = Boolean(isActiveMarkdown && mdPreviewMode);

  const editorNode = (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      {isActiveMarkdown && (
        <LabNoteToolbar
          previewMode={showMdPreview}
          onFormatAction={handleLabNoteFormat}
          onTogglePreview={() => setMdPreviewMode((v) => !v)}
          onDiscussNote={handleDiscussActiveNote}
          onExportMarkdown={handleExportActiveMarkdown}
        />
      )}
      <div className={showMdPreview ? 'hidden' : 'flex min-h-0 min-w-0 flex-1 flex-col'}>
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
          useServerEnvKey={serverGeminiUnlocked}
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
      </div>
      {showMdPreview && workspace.activeFile && (
        <div
          data-testid="lab-note-preview"
          className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-[var(--bg-editor)] px-4 py-5 sm:px-7"
        >
          <div className="mx-auto w-full max-w-[65ch]">
            <Suspense
              fallback={
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  Loading preview...
                </div>
              }
            >
              <ForumMarkdown
                content={workspace.activeFile.content}
                variant="editorial"
                onOpenSnippet={handleOpenSnippetInIde}
              />
            </Suspense>
          </div>
        </div>
      )}
    </div>
  );

  const readerPaneNode = activeDoc ? (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center bg-[var(--bg-editor)] text-xs text-[var(--text-muted)]">
          Loading document reader...
        </div>
      }
    >
      <DocumentReaderPane
        document={activeDoc}
        index={activeDocIndex}
        isIndexing={docVault.indexingIds.includes(activeDoc.id)}
        loadBytes={docVault.getDocumentBytes}
        loadBlobUrl={docVault.getDocumentBlobUrl}
        isPinnedToAi={ai.pinnedDocIds.includes(activeDoc.id)}
        onTogglePinToAi={(docId) => void ai.togglePinDocument(docId)}
        viewMode={readerViewMode}
        onToggleViewMode={
          !isMobile && !isTablet
            ? () => setReaderViewMode((m) => (m === 'split' ? 'expanded' : 'split'))
            : undefined
        }
        onClose={docVault.closeDocument}
        jumpToPage={jumpToPageTarget}
        onPageChange={(docId, page) => {
          setActiveDocPage(page);
          void docVault.updateLastPage(docId, page);
        }}
        onRunPageOcr={docVault.runPageOcr}
        onSummarizeWithAi={handleSummarizeDocumentWithAi}
        summarizing={summarizingDocId === activeDoc.id && ai.isStreaming}
        onAskAiSelection={handleAskAiAboutSelection}
        onQuoteToNote={handleQuoteToNote}
        onDiscussSelection={handleDiscussSelection}
        onOpenSnippet={handleOpenSnippetInIde}
      />
    </Suspense>
  ) : null;

  const paletteFiles = useMemo<WorkspaceFile[]>(() => {
    if (docVault.documents.length === 0) return workspace.files;
    const docEntries: WorkspaceFile[] = docVault.documents.map((doc) => ({
      id: `__doc__:${doc.id}`,
      name: doc.name,
      path: `docs/${doc.name}`,
      content: '',
      language: (doc.ext.replace('.', '').toUpperCase() || 'DOC') as SupportedLanguageId,
      updatedAt: doc.updatedAt,
    }));
    return [...workspace.files, ...docEntries];
  }, [docVault.documents, workspace.files]);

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
              PDFs open in Split Reader; code files &amp; screenshots open in Import review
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
        onOpenWhatsNew={openWhatsNew}
        hasUnreadUpdates={hasUnreadUpdates}
        onOpenStorage={() => openSettingsOnTab('storage')}
        onOpenSettings={(tab) => openSettingsOnTab(tab)}
        onOpenCommandPalette={() => setPaletteQuery('')}
        authUser={auth.user}
        onOpenAuth={auth.configured ? () => setAuthModalOpen(true) : undefined}
        onSignOut={auth.configured ? handleSignOut : undefined}
        onOpenAccountSettings={() => openSettingsOnTab('account')}
        pendingSecurityAlertCount={deviceSecurity.pendingAlerts.length}
        canAnnounce={announcements.enabled && announcements.canAnnounce}
        hasActiveAnnouncement={announcements.count > 0}
        maintenanceEnabled={announcements.enabled && announcements.maintenance.enabled}
        maintenanceBusy={announcements.maintenanceBusy}
        onToggleMaintenance={async (nextEnabled) => {
          try {
            const res = await announcements.setMaintenanceMode(nextEnabled);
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
          }
        }}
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
        appMode={appMode}
        onChangeAppMode={setAppMode}
        onOpenExportToLab={() => setExportToLabOpen(true)}
        linkedLabFolder={linkedLabFolder}
        onOpenLinkedFolder={(folderId) => {
          researchLab.setActiveFolderId(folderId);
          setAppMode('lab');
        }}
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
        <main className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
          <div
            className={
              appMode === 'lab'
                ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
                : 'hidden'
            }
          >
            {layout.aiRailOpen && layout.mobileTab === 'ai' ? aiRailNode : researchLabHomeNode}
          </div>
          <div
            className={
              appMode === 'code'
                ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
                : 'hidden'
            }
          >
            <div
              className={
                layout.mobileTab === 'code'
                  ? 'flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
                  : 'hidden'
              }
            >
              {activeDoc && (
                <div
                  data-testid="narrow-code-reader-toggle"
                  className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                >
                  <fieldset
                    aria-label="Switch between Code and Document Reader"
                    className="m-0 grid w-full grid-cols-2 gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs"
                  >
                    <button
                      type="button"
                      aria-pressed={narrowCodeView === 'code'}
                      onClick={() => setNarrowCodeView('code')}
                      className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded font-medium transition-colors ${
                        narrowCodeView === 'code'
                          ? 'bg-[var(--bg-surface)] text-[var(--accent)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      <Code2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Code</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={narrowCodeView === 'reader'}
                      onClick={() => setNarrowCodeView('reader')}
                      className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded font-medium transition-colors ${
                        narrowCodeView === 'reader'
                          ? 'bg-[var(--bg-surface)] text-[var(--accent)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span className="truncate">Reader</span>
                    </button>
                  </fieldset>
                </div>
              )}
              <div
                className={
                  activeDoc && narrowCodeView === 'reader'
                    ? 'hidden'
                    : 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
                }
              >
                {editorNode}
              </div>
              {activeDoc && narrowCodeView === 'reader' && (
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                  {readerPaneNode}
                </div>
              )}
            </div>
            {layout.mobileTab === 'console' && dockNode}
            {layout.mobileTab === 'ai' && aiRailNode}
            {layout.mobileTab === 'files' && fileRailNode}
          </div>
        </main>
      ) : (
        <main className="relative z-10 flex min-h-0 flex-1 overflow-hidden lg:gap-0.5">
          {/* Tab 1: Research Lab Home & Expanded Folder Workspace */}
          <div
            className={
              appMode === 'lab'
                ? 'flex min-h-0 min-w-0 flex-1 overflow-hidden lg:rounded-[10px] lg:border lg:border-[var(--border-subtle)]'
                : 'hidden'
            }
          >
            {researchLabHomeNode}
          </div>

          {/* Tab 2: Code Studio Workbench (kept mounted via CSS visibility to preserve Monaco & terminal state) */}
          <div
            className={
              appMode === 'code'
                ? 'flex min-h-0 min-w-0 flex-1 overflow-hidden lg:gap-0.5'
                : 'hidden'
            }
          >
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
              {isTablet && activeDoc ? (
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-editor)]">
                  <div
                    data-testid="narrow-code-reader-toggle"
                    className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1"
                  >
                    <fieldset
                      aria-label="Switch between Code and Document Reader"
                      className="m-0 inline-grid grid-cols-2 gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs"
                    >
                      <button
                        type="button"
                        aria-pressed={narrowCodeView === 'code'}
                        onClick={() => setNarrowCodeView('code')}
                        className={`inline-flex h-7 items-center justify-center gap-1.5 rounded px-3 font-medium transition-colors ${
                          narrowCodeView === 'code'
                            ? 'bg-[var(--bg-surface)] text-[var(--accent)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        <Code2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Code</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={narrowCodeView === 'reader'}
                        onClick={() => setNarrowCodeView('reader')}
                        className={`inline-flex h-7 items-center justify-center gap-1.5 rounded px-3 font-medium transition-colors ${
                          narrowCodeView === 'reader'
                            ? 'bg-[var(--bg-surface)] text-[var(--accent)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Reader</span>
                      </button>
                    </fieldset>
                    <span className="min-w-0 truncate font-mono text-[11.5px] text-[var(--text-muted)]">
                      {activeDoc.name}
                    </span>
                  </div>
                  <div
                    className={
                      narrowCodeView === 'reader'
                        ? 'hidden'
                        : 'v3-enter-editor min-h-0 min-w-0 flex-1 overflow-hidden'
                    }
                  >
                    {editorNode}
                  </div>
                  {narrowCodeView === 'reader' && (
                    <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{readerPaneNode}</div>
                  )}
                </div>
              ) : (
                <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden lg:gap-0.5">
                  {activeDoc && readerViewMode === 'split' && (
                    <>
                      <div
                        style={{ width: effectiveReaderPaneWidth }}
                        className="min-h-0 shrink-0 overflow-hidden bg-[var(--bg-editor)] lg:rounded-[10px] lg:border lg:border-[var(--border-subtle)]"
                      >
                        {readerPaneNode}
                      </div>
                      <ResizableSplitter
                        direction="horizontal"
                        ariaLabel="Resize Document Reader"
                        testId="reader-pane-splitter"
                        className="lg:bg-transparent"
                        onResizeDelta={(dx) =>
                          setReaderPaneWidth((prev) =>
                            Math.min(maxReaderSplitWidth, Math.max(240, prev + dx))
                          )
                        }
                        onReset={() => setReaderPaneWidth(440)}
                      />
                    </>
                  )}
                  <div
                    className={`v3-enter-editor min-h-0 min-w-0 flex-1 overflow-hidden bg-[var(--bg-editor)] lg:rounded-[10px] lg:border lg:border-[var(--border-subtle)] ${
                      activeDoc && readerViewMode === 'expanded' ? 'hidden' : ''
                    }`}
                  >
                    {editorNode}
                  </div>
                  {activeDoc && readerViewMode === 'expanded' && (
                    <div className="min-h-0 min-w-0 flex-1 overflow-hidden bg-[var(--bg-editor)] lg:rounded-[10px] lg:border lg:border-[var(--border-subtle)]">
                      {readerPaneNode}
                    </div>
                  )}
                </div>
              )}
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
          </div>

          {/* Right AI Rail (Docked) — accessible in BOTH Research Lab & Code Studio */}
          {!isTablet &&
            layout.aiRailOpen &&
            !layout.focusMode &&
            aiPanelMode === 'docked' && (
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
                className="v3-enter-right relative z-10 h-full shrink-0 overflow-hidden lg:rounded-[10px]"
              >
                {aiRailNode}
              </div>
            </>
          )}
          {!isMobile &&
            !isTablet &&
            layout.aiRailOpen &&
            !layout.focusMode &&
            (aiPanelMode === 'floating' || aiPanelMode === 'minimized') && (
              <FloatingAiPanel
                mode={aiPanelMode}
                geometry={floatingAiGeo}
                onGeometryChange={setFloatingAiGeo}
                onDockRight={() => setAiPanelMode('docked')}
                onMinimize={() => setAiPanelMode('minimized')}
                onRestore={() => setAiPanelMode(lastUnminimizedAiModeRef.current)}
                isStreaming={ai.isStreaming}
                hasAlert={ai.watchdogStatus === 'alert'}
                appMode={appMode}
              >
                {aiRailNode}
              </FloatingAiPanel>
            )}
          {isTablet &&
            !layout.focusMode &&
            ((appMode === 'code' && layout.leftRailOpen) || layout.aiRailOpen) && (
            <div className="absolute inset-0 z-40 flex">
              <button
                type="button"
                aria-label="Close drawer"
                tabIndex={-1}
                className="absolute inset-0 cursor-default border-0 p-0"
                style={{ backgroundColor: 'color-mix(in srgb, var(--bg-shell) 68%, transparent)' }}
                onClick={() => setLayout((p) => ({ ...p, leftRailOpen: false, aiRailOpen: false }))}
              />
              {appMode === 'code' && layout.leftRailOpen && (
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
      {appMode === 'code' && (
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
      )}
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
            documentTotalBytes={docVault.totalBytes}
            documentMaxBytes={docVault.maxBytes}
            documentCount={docVault.documents.length}
            documentStorageMode={docVault.storageMode}
            onRefreshDocuments={docVault.refreshDocuments}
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
      <ExportToLabModal
        open={exportToLabOpen}
        onClose={() => setExportToLabOpen(false)}
        fileName={workspace.activeFile?.name ?? 'solution.cpp'}
        language={workspace.activeFile?.language ?? 'cpp'}
        code={workspace.activeFile?.content ?? ''}
        compilerOutput={terminalOutput}
        folders={researchLab.foldersWithStats}
        defaultFolderId={linkedLabFolder?.folderId ?? researchLab.activeFolderId}
        onCreateFolder={researchLab.createFolder}
        onConfirmExport={handleConfirmExportToLab}
      />
      {importOpen && (
        <Suspense fallback={null}>
          <ImportFileModal
            open={importOpen}
            initialFiles={importInitialFiles}
            initialImageBlob={importInitialImageBlob}
            initialDriveUrl={importInitialDriveUrl}
            onClose={closeImportModal}
            onInsertFiles={workspace.importFiles}
            onSaveToDocumentVault={handleSaveToDocumentVaultFromImport}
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
            composerDraft={forumComposerDraft}
            onSaveToLabNote={handleSaveForumPostToLabNote}
            onOpenSnippet={handleOpenSnippetInIde}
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
        files={paletteFiles}
        onSelectFile={(id) => {
          if (id.startsWith('__doc__:')) {
            setAppMode('code');
            handleOpenDocument(id.slice('__doc__:'.length), { split: true });
            return;
          }
          workspace.selectFile(id);
          setAppMode('code');
          if (isMobile || isTablet) setNarrowCodeView('code');
        }}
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
        onOpenWhatsNew={openWhatsNew}
        onOpenStorage={() => openSettingsOnTab('storage')}
        onToggleSyncPanel={() => setSyncPanelOpen((v) => !v)}
        onOpenExportToLab={() => setExportToLabOpen(true)}
        onOpenSettings={() => openSettingsOnTab()}
        appMode={appMode}
        onChangeAppMode={setAppMode}
      />
    </div>
  );
};
