import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import {
  Sparkles,
  MessageSquare,
  Stethoscope,
  Settings as SettingsIcon,
  Check,
  AlertTriangle,
  Send,
  Wand2,
  Copy,
  ShieldAlert,
  Zap,
  Mic,
  MicOff,
  Loader2,
  ScreenShare,
  Paperclip,
  X,
  Bot,
  Radio,
  FileCode,
  CornerDownLeft,
  ArrowRight,
  HelpCircle,
  Code2,
  Shield,
  Layers,
  PanelRightClose,
  Trash2,
  Minus,
  ChevronDown,
  ChevronRight,
  Square,
  Plus,
  Search,
  List,
  History,
  StopCircle,
} from 'lucide-react';
import { playBubblePop } from '../navbar/LiquidNavbar';
import { parseStreamPayload } from '../../utils/streamParser';
import { getLiveEditorContext, parseLineAnchors } from '../../utils/editorContext';
import {
  CompilerDiagnostic,
  AIBugReport,
  AgentSettings,
  ChatMessage,
  ChatAttachment,
  UserAITier,
  SupportedLanguageId,
  PseudocodeDialectId,
  GrammarCheckResult,
  ChatThread,
  ThinkingLevelOverride,
} from '../../types';
import { redactSecrets, loadVaultConfig, getNextApiKey, decryptSecret } from '../../utils/cryptoVault';
import { detectCodeLanguage, getLanguageDefinition } from '../../config/languages';

interface AIAgentPanelProps {
  diagnostics?: CompilerDiagnostic[];
  bugReports: AIBugReport[];
  isAnalyzing: boolean;
  settings: AgentSettings;
  onOpenSettings: () => void;
  onUpdateTier?: (tier: UserAITier) => void;
  onApplyFix: (report: AIBugReport) => void;
  onApplyDiagnosticFix?: (diag: CompilerDiagnostic) => void;
  onApplyCodeToEditor?: (code: string, targetLang?: string) => void;
  onSelectBugReport: (report: AIBugReport | null) => void;
  selectedBugReportId: string | null;
  onSendMessage: (content: string, attachments?: ChatAttachment[]) => void;
  chatMessages: ChatMessage[];
  isChatLoading: boolean;
  activeCode: string;
  activeFileName: string;
  editorInstance?: any;
  compilerStdout?: string;
  compilerStderr?: string;
  isRemoteControlGranted: boolean;
  isRemoteControlActive?: boolean;
  remoteControlStatus?: 'idle' | 'analyzing' | 'editing' | 'compiling' | 'auto_healing';
  remoteTargetFile?: string;
  onToggleRemoteControl?: () => void;
  onStopRemoteControl?: () => void;
  onRequestRemoteControl: () => void;
  onRevokeRemoteControl: () => void;
  isLiveVoiceActive: boolean;
  onToggleLiveVoice: () => void;
  fileCount?: number;
  onClose?: () => void;
  onMinimize?: () => void;
  activeLanguage?: SupportedLanguageId | string;
  pseudocodeDialect?: PseudocodeDialectId | string;
  activeTab?: 'chat' | 'doctor' | 'grammar';
  onTabChange?: (tab: 'chat' | 'doctor' | 'grammar') => void;
  onTriggerGrammarCheck?: () => void;
  grammarResult?: GrammarCheckResult | null;
  isGrammarChecking?: boolean;
  onClearChat?: () => void;
  isAdmin?: boolean;
  // Multi-thread Chat & Thinking Level Props
  threads?: ChatThread[];
  activeThreadId?: string;
  onCreateThread?: (title?: string, mode?: 'general' | 'code' | 'doctor') => void;
  onSwitchThread?: (id: string) => void;
  onDeleteThread?: (id: string) => void;
  onRenameThread?: (id: string, newTitle: string) => void;
  thinkingLevelOverride?: ThinkingLevelOverride;
  onUpdateThinkingLevel?: (level: ThinkingLevelOverride) => void;
  onStopStreaming?: () => void;
}

export const AIAgentPanel: React.FC<AIAgentPanelProps> = ({
  diagnostics = [],
  bugReports = [],
  isAnalyzing,
  settings,
  onOpenSettings,
  onUpdateTier,
  onApplyFix,
  onApplyDiagnosticFix,
  onApplyCodeToEditor,
  onSelectBugReport,
  selectedBugReportId,
  onSendMessage,
  chatMessages,
  isChatLoading,
  activeCode,
  activeFileName,
  editorInstance,
  compilerStdout = '',
  compilerStderr = '',
  isRemoteControlGranted,
  isRemoteControlActive = false,
  remoteControlStatus = 'idle',
  remoteTargetFile = '',
  onToggleRemoteControl,
  onStopRemoteControl,
  onRequestRemoteControl,
  onRevokeRemoteControl,
  isLiveVoiceActive,
  onToggleLiveVoice,
  fileCount = 0,
  onClose,
  onMinimize,
  activeLanguage = 'cpp',
  pseudocodeDialect = 'universal',
  activeTab: externalTab,
  onTabChange,
  onTriggerGrammarCheck,
  grammarResult,
  isGrammarChecking = false,
  onClearChat,
  isAdmin = false,
  threads = [],
  activeThreadId,
  onCreateThread,
  onSwitchThread,
  onDeleteThread,
  onRenameThread,
  thinkingLevelOverride = 'AUTO',
  onUpdateThinkingLevel,
  onStopStreaming,
}) => {
  const [internalTab, setInternalTab] = useState<'chat' | 'doctor' | 'grammar'>('chat');
  const activeTab = externalTab || internalTab;
  const setActiveTab = (tab: 'chat' | 'doctor' | 'grammar') => {
    setInternalTab(tab);
    if (onTabChange) onTabChange(tab);
  };

  const [isThreadDrawerOpen, setIsThreadDrawerOpen] = useState<boolean>(false);
  const [threadSearchQuery, setThreadSearchQuery] = useState<string>('');
  const [rateLimitCooldown, setRateLimitCooldown] = useState<number>(0);

  const handleJumpToLine = useCallback(
    (startLine: number, endLine?: number) => {
      if (!editorInstance) {
        toast.info(`Referenced line ${startLine}. Open file in editor to jump.`);
        return;
      }
      try {
        editorInstance.revealLineInCenter(startLine);
        editorInstance.setPosition({ lineNumber: startLine, column: 1 });
        const monaco = (window as any).monaco;
        if (monaco) {
          const targetEnd = endLine || startLine;
          const decorations = editorInstance.deltaDecorations([], [
            {
              range: new monaco.Range(startLine, 1, targetEnd, 1),
              options: {
                isWholeLine: true,
                className: 'bg-cyan-500/25 border-l-2 border-cyan-400',
              },
            },
          ]);
          setTimeout(() => {
            try {
              editorInstance.deltaDecorations(decorations, []);
            } catch {}
          }, 2200);
        }
      } catch (err) {
        console.warn('[JumpToLine] Error scrolling editor:', err);
      }
    },
    [editorInstance]
  );

  // Content-Mismatch Guard: detect language from code & filename if not switched
  const effectiveLanguage = useMemo(() => {
    return detectCodeLanguage(activeCode, activeFileName, activeLanguage);
  }, [activeCode, activeFileName, activeLanguage]);

  const activeLanguageName = useMemo(() => {
    const def = getLanguageDefinition(effectiveLanguage as any);
    return def ? def.name : 'Code';
  }, [effectiveLanguage]);

  const [inputMessage, setInputMessage] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);

  // Clear stale code context attachments when active file tab switches
  useEffect(() => {
    setAttachments((prev) => prev.filter((a) => !a.name.endsWith('_context.json')));
  }, [activeFileName]);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [interimSpeech, setInterimSpeech] = useState('');
  const [isScreenCapturing, setIsScreenCapturing] = useState(false);
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);
  const [appliedCodeId, setAppliedCodeId] = useState<string | null>(null);
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const speechFailedRef = useRef<boolean>(false);
  const isHoldModeRef = useRef(false);
  const holdTimeoutRef = useRef<any>(null);
  const timerIntervalRef = useRef<any>(null);
  const accumulatedTranscriptRef = useRef('');
  const isRecordingRef = useRef(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  const totalIssues = diagnostics.length + bugReports.length;

  // Auto-scroll chat to bottom
  useEffect(() => {
    if (activeTab === 'chat') {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages, activeTab, isChatLoading]);

  // Adjust textarea height dynamically
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 140)}px`;
    }
  }, [inputMessage]);

  const cleanupRecordingStream = useCallback(() => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (holdTimeoutRef.current) {
      clearTimeout(holdTimeoutRef.current);
      holdTimeoutRef.current = null;
    }
    if (mediaStreamRef.current) {
      try {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      } catch {}
      mediaStreamRef.current = null;
    }
    if (mediaRecorderRef.current) {
      try {
        if (mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {}
      mediaRecorderRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort?.();
      } catch {}
      recognitionRef.current = null;
    }
    isRecordingRef.current = false;
    setIsRecording(false);
    setRecordingDuration(0);
  }, []);

  useEffect(() => {
    return () => {
      cleanupRecordingStream();
    };
  }, [cleanupRecordingStream]);

  // Voice recording: Supports both Click-to-Toggle and Push-to-Talk (Hold)
  const startVoiceRecording = async () => {
    if (isRecordingRef.current) return;

    if (!navigator.mediaDevices?.getUserMedia) {
      toast.error('Audio recording is not supported in this browser environment.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      accumulatedTranscriptRef.current = '';
      setInterimSpeech('');
      setRecordingDuration(0);
      isRecordingRef.current = true;
      setIsRecording(true);

      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = setInterval(() => {
        setRecordingDuration((prev) => prev + 1);
      }, 1000);

      // Standard MediaRecorder (works in Brave, Chrome, Safari, Firefox, Edge)
      let chosenMime = '';
      if (typeof MediaRecorder !== 'undefined') {
        if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) chosenMime = 'audio/webm;codecs=opus';
        else if (MediaRecorder.isTypeSupported('audio/webm')) chosenMime = 'audio/webm';
        else if (MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')) chosenMime = 'audio/ogg;codecs=opus';
        else if (MediaRecorder.isTypeSupported('audio/mp4')) chosenMime = 'audio/mp4';

        try {
          const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
          recorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) {
              audioChunksRef.current.push(e.data);
            }
          };
          recorder.start(100);
          mediaRecorderRef.current = recorder;
        } catch (recorderErr) {
          console.warn('MediaRecorder init warning:', recorderErr);
        }
      }

      // Parallel Web Speech API for real-time live preview (when supported and unblocked)
      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

      if (SpeechRecognition) {
        try {
          const recognition = new SpeechRecognition();
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.lang = 'en-US';

          recognition.onresult = (event: any) => {
            let interim = '';
            let final = '';

            for (let i = event.resultIndex; i < event.results.length; ++i) {
              if (event.results[i].isFinal) {
                final += event.results[i][0].transcript;
              } else {
                interim += event.results[i][0].transcript;
              }
            }

            if (final) {
              accumulatedTranscriptRef.current +=
                (accumulatedTranscriptRef.current ? ' ' : '') + final.trim();
              setInputMessage(accumulatedTranscriptRef.current);
              setInterimSpeech(accumulatedTranscriptRef.current);
            } else if (interim) {
              const liveText = (accumulatedTranscriptRef.current ? accumulatedTranscriptRef.current + ' ' : '') + interim;
              setInputMessage(liveText);
              setInterimSpeech(liveText);
            }
          };

          // NEVER abort on SpeechRecognition error: In Brave or without Google Speech, MediaRecorder continues smoothly
          recognition.onerror = (e: any) => {
            console.warn('SpeechRecognition notification (MediaRecorder captures audio):', e?.error || e);
            if (e?.error === 'network' || e?.error === 'not-allowed' || e?.error === 'service-not-allowed') {
              speechFailedRef.current = true;
            }
          };

          recognition.onend = () => {
            // Keep recording active until user explicitly stops
          };

          recognitionRef.current = recognition;
          try {
            recognition.start();
          } catch (recStartErr) {
            console.warn('SpeechRecognition.start() failed:', recStartErr);
          }
        } catch (speechErr) {
          console.warn('Web Speech API unavailable (MediaRecorder will handle dictation):', speechErr);
        }
      }
    } catch (err: any) {
      console.error('Microphone error:', err);
      cleanupRecordingStream();
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        toast.error('Microphone permission was denied. Please allow microphone access in your browser address bar.');
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        toast.error('No microphone found on your device.');
      } else {
        toast.error(`Unable to access microphone: ${err.message || 'Please check mic permissions'}`);
      }
    }
  };

  const stopVoiceRecording = async (shouldCancel: boolean = false) => {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    setIsRecording(false);

    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (holdTimeoutRef.current) {
      clearTimeout(holdTimeoutRef.current);
      holdTimeoutRef.current = null;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.requestData();
        recorder.stop();
      } catch {}
    }

    if (mediaStreamRef.current) {
      try {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      } catch {}
      mediaStreamRef.current = null;
    }

    if (shouldCancel) {
      setInterimSpeech('');
      audioChunksRef.current = [];
      accumulatedTranscriptRef.current = '';
      setRecordingDuration(0);
      toast.info('Voice recording cancelled');
      return;
    }

    const liveTranscript = (accumulatedTranscriptRef.current || interimSpeech).trim();
    if (liveTranscript) {
      setInputMessage((prev) => (prev ? `${prev} ${liveTranscript}` : liveTranscript));
      setInterimSpeech('');
      audioChunksRef.current = [];
      setRecordingDuration(0);
      playBubblePop();
      toast.success('Spoken prompt transcribed!');
      return;
    }

    const chunks = [...audioChunksRef.current];
    audioChunksRef.current = [];
    setRecordingDuration(0);

    if (chunks.length > 0) {
      const mimeType = recorder?.mimeType || 'audio/webm';
      const audioBlob = new Blob(chunks, { type: mimeType });

      if (audioBlob.size > 800) {
        setIsTranscribing(true);
        toast.loading('Transcribing voice...', { id: 'transcribe-status' });

        // Tier 2: Attempt keyless client-side Web Whisper (WASM/WebAudio via CDN)
        let localTranscript = '';
        try {
          const loadModule = new Function('url', 'return import(url)');
          const { pipeline } = await loadModule('https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2');
          const transcriber = await pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny.en', { quantized: true });
          const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
          const arrayBuffer = await audioBlob.arrayBuffer();
          const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
          const channelData = audioBuffer.getChannelData(0);
          const out = await transcriber(channelData);
          if (out && typeof out.text === 'string' && out.text.trim()) {
            localTranscript = out.text.trim();
          }
        } catch (whisperErr) {
          console.warn('Local Whisper unavailable, routing to transcription route:', whisperErr);
        }

        if (localTranscript) {
          toast.dismiss('transcribe-status');
          setInputMessage((prev) => (prev ? `${prev} ${localTranscript}` : localTranscript));
          playBubblePop();
          toast.success('Spoken prompt transcribed via Whisper AI!');
          setIsTranscribing(false);
          setInterimSpeech('');
          return;
        }

        // Tier 3: Route to backend /api/agent/transcribe (uses user key if available, or backend default)
        try {
          const reader = new FileReader();
          reader.onloadend = async () => {
            try {
              const base64Audio = reader.result as string;

              let apiKey = settings.apiKey || '';
              let customEndpoint = settings.customEndpoint || '';
              try {
                const vault = await loadVaultConfig();
                if (vault && vault.apiKeys && vault.apiKeys.length > 0) {
                  const rotated = getNextApiKey(vault.apiKeys);
                  apiKey = rotated.key;
                  customEndpoint = vault.customEndpoint || customEndpoint;
                } else {
                  const encKey = localStorage.getItem(`cpp_studio_key_${settings.provider}`);
                  if (encKey) apiKey = await decryptSecret(encKey);
                  const encEp = localStorage.getItem(`cpp_studio_endpoint_${settings.provider}`);
                  if (encEp) customEndpoint = await decryptSecret(encEp);
                }
              } catch (vaultErr) {
                console.warn('Vault credentials check:', vaultErr);
              }

              const res = await fetch('/api/agent/transcribe', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-ai-provider': settings.provider || 'gemini',
                  'x-ai-api-key': apiKey || '',
                  'x-ai-endpoint': customEndpoint || '',
                  'x-user-api-key': apiKey || '',
                  'x-user-endpoint': customEndpoint || '',
                },
                body: JSON.stringify({
                  audioData: base64Audio,
                  mimeType: audioBlob.type || 'audio/webm',
                  settings: {
                    ...settings,
                    apiKey,
                    customEndpoint,
                  },
                }),
              });

              const data = await res.json();
              toast.dismiss('transcribe-status');

              if (data.transcript && data.transcript.trim()) {
                const text = data.transcript.trim();
                setInputMessage((prev) => (prev ? `${prev} ${text}` : text));
                playBubblePop();
                toast.success('Spoken prompt transcribed!');
              } else if (data.error) {
                toast.error(data.error);
              } else {
                toast.info('No words detected. Please speak clearly and try again.');
              }
            } catch (postErr: any) {
              toast.dismiss('transcribe-status');
              console.error('Audio transcription request failed:', postErr);
              toast.error('Voice transcription request failed. Check network connection.');
            } finally {
              setIsTranscribing(false);
              setInterimSpeech('');
            }
          };
          reader.readAsDataURL(audioBlob);
        } catch (blobErr) {
          toast.dismiss('transcribe-status');
          setIsTranscribing(false);
          setInterimSpeech('');
          console.error('Failed to read audio blob:', blobErr);
        }
      } else {
        toast.info('Recording was too short. Speak and hold or click the mic.');
        setInterimSpeech('');
      }
    } else {
      setInterimSpeech('');
    }
  };

  // Mouse & Touch interaction handlers for Click-to-Toggle and Push-to-Talk
  const handleMicMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;

    if (isRecordingRef.current) {
      stopVoiceRecording(false);
      return;
    }

    isHoldModeRef.current = false;
    if (holdTimeoutRef.current) clearTimeout(holdTimeoutRef.current);

    holdTimeoutRef.current = setTimeout(() => {
      isHoldModeRef.current = true;
    }, 280);

    startVoiceRecording();
  };

  const handleMicMouseUp = (e: React.MouseEvent) => {
    if (e.button !== 0) return;

    if (holdTimeoutRef.current) {
      clearTimeout(holdTimeoutRef.current);
      holdTimeoutRef.current = null;
    }

    if (isHoldModeRef.current) {
      isHoldModeRef.current = false;
      stopVoiceRecording(false);
    }
  };

  const handleMicMouseLeave = () => {
    if (holdTimeoutRef.current) {
      clearTimeout(holdTimeoutRef.current);
      holdTimeoutRef.current = null;
    }
    if (isHoldModeRef.current) {
      isHoldModeRef.current = false;
      stopVoiceRecording(false);
    }
  };

  const handleMicTouchStart = () => {
    if (isRecordingRef.current) {
      stopVoiceRecording(false);
      return;
    }

    isHoldModeRef.current = false;
    if (holdTimeoutRef.current) clearTimeout(holdTimeoutRef.current);

    holdTimeoutRef.current = setTimeout(() => {
      isHoldModeRef.current = true;
    }, 280);

    startVoiceRecording();
  };

  const handleMicTouchEnd = () => {
    if (holdTimeoutRef.current) {
      clearTimeout(holdTimeoutRef.current);
      holdTimeoutRef.current = null;
    }

    if (isHoldModeRef.current) {
      isHoldModeRef.current = false;
      stopVoiceRecording(false);
    }
  };

  const handleMicClick = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  // Decoupled Code Sharing for AI Code Context (Bypasses Screen Capture Entirely)
  const handleShareCodeContext = useCallback(() => {
    try {
      const live = getLiveEditorContext(editorInstance, activeCode, activeFileName || 'main.cpp');
      const currentCode = live.code;
      const fileName = live.fileName;
      const totalLines = live.lineCount;
      const numberedCode = live.numberedCode;

      const editor = editorInstance || ((window as any).monaco?.editor?.getEditors?.()[0]);

      // 2. Cursor position & text selection
      let cursorPosition: { line: number; column: number } | null = null;
      let selectionInfo: {
        startLine: number;
        startColumn: number;
        endLine: number;
        endColumn: number;
        selectedText: string;
      } | null = null;

      if (editor) {
        const pos = editor.getPosition?.();
        if (pos) {
          cursorPosition = { line: pos.lineNumber, column: pos.column };
        }
        const sel = editor.getSelection?.();
        if (sel && (sel.startLineNumber !== sel.endLineNumber || sel.startColumn !== sel.endColumn)) {
          const model = editor.getModel?.();
          const selectedText = model ? model.getValueInRange(sel) : '';
          if (selectedText) {
            selectionInfo = {
              startLine: sel.startLineNumber,
              startColumn: sel.startColumn,
              endLine: sel.endLineNumber,
              endColumn: sel.endColumn,
              selectedText,
            };
          }
        }
      }

      // 3. Compiler terminal stdout & stderr
      const stdout = (compilerStdout || '').trim();
      const stderr = (compilerStderr || '').trim();

      // 4. Build structured code context object (Zero OCR)
      const codeContextPayload = {
        type: 'editor_code_context',
        fileName,
        totalLines,
        language: effectiveLanguage,
        cursorPosition,
        selection: selectionInfo,
        compilerTerminal: {
          stdout,
          stderr,
          hasErrors: Boolean(stderr && stderr.length > 0),
        },
        code: currentCode,
        numberedCode,
      };

      const jsonString = JSON.stringify(codeContextPayload, null, 2);
      const base64Data = btoa(unescape(encodeURIComponent(jsonString)));
      const dataUrl = `data:application/json;base64,${base64Data}`;

      setAttachments((prev) => [
        ...prev.filter((a) => a.name !== `${fileName}_context.json`),
        {
          name: `${fileName}_context.json`,
          type: 'application/json',
          dataUrl,
        },
      ]);

      if (!inputMessage.trim()) {
        if (selectionInfo?.selectedText) {
          setInputMessage(
            `Please analyze the selected lines (${selectionInfo.startLine}-${selectionInfo.endLine}) in \`${fileName}\` and check the compiler output.`
          );
        } else if (stderr) {
          setInputMessage(
            `Please review \`${fileName}\` to resolve the compiler error:\n${stderr.split('\n')[0]}`
          );
        } else {
          setInputMessage(
            `Please review my active code in \`${fileName}\` and terminal output.`
          );
        }
      }

      setActiveTab('chat');
      toast.success(`Attached ${fileName} code & compiler context (direct raw JSON, zero OCR)!`);
    } catch (err: any) {
      console.error('Failed to capture code context:', err);
      toast.error(`Failed to capture code context: ${err?.message || 'Unknown error'}`);
    }
  }, [
    editorInstance,
    activeCode,
    activeFileName,
    effectiveLanguage,
    compilerStdout,
    compilerStderr,
    inputMessage,
    setActiveTab,
  ]);

  // Screen Capture (getDisplayMedia) - Visual Tab Snapshot with Settle Delay & Clean Native Cleanup
  const handleCaptureScreen = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast.error('Screen capture API is not available on this browser.');
      return;
    }

    let stream: MediaStream | null = null;
    let video: HTMLVideoElement | null = null;

    try {
      setIsScreenCapturing(true);
      toast.loading('Select tab or window to capture...', { id: 'screen-capture-status' });

      // 1. Await user picker selection
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          displaySurface: 'browser',
          frameRate: { ideal: 30 },
        } as any,
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        systemAudio: 'exclude',
        surfaceSwitching: 'include',
      } as any);

      toast.loading('Settling view and capturing frame...', { id: 'screen-capture-status' });

      video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;

      // 2. Introduce a focus/render settle delay before sampling:
      // Wait for browser picker dismiss and backdrop removal
      await new Promise((resolve) => setTimeout(resolve, 650));
      await video.play();

      // 3. Verify video.videoWidth and video.videoHeight exist and video.readyState >= 2
      if (video.readyState < 2) {
        await new Promise<void>((resolve) => {
          const timeout = setTimeout(resolve, 600);
          video!.onloadeddata = () => {
            clearTimeout(timeout);
            resolve();
          };
        });
      }

      if ('requestVideoFrameCallback' in video) {
        await new Promise<void>((resolve) => {
          (video as any).requestVideoFrameCallback(() => {
            resolve();
          });
        });
      }

      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height || video.readyState < 2) {
        throw new Error('Video dimensions or frame data unavailable after picker dismissal.');
      }

      // 4. Render the frame onto an offscreen canvas at full resolution
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not get 2D canvas context.');
      }
      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/png', 1.0);

      // 5. Clean up immediately: Call track.stop() on all tracks in the MediaStream
      // so the native browser "Sharing this tab" indicator bar disappears immediately.
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });

      if (dataUrl) {
        setAttachments((prev) => [
          ...prev,
          {
            name: `screen_${Date.now()}.png`,
            type: 'image/png',
            dataUrl,
          },
        ]);
        setActiveTab('chat');
        toast.success('Screenshot captured and attached to prompt!', { id: 'screen-capture-status' });
      } else {
        throw new Error('Failed to capture frame from video stream');
      }
    } catch (err: any) {
      if (
        err?.name === 'NotAllowedError' ||
        err?.name === 'AbortError' ||
        err?.message?.toLowerCase().includes('permission denied') ||
        err?.message?.toLowerCase().includes('cancel')
      ) {
        toast.info('Screen capture cancelled by user', { id: 'screen-capture-status' });
      } else {
        toast.error(`Screen capture error: ${err?.message || 'Failed to capture frame'}`, {
          id: 'screen-capture-status',
        });
      }
    } finally {
      // Guaranteed cleanup to prevent unclosed media tracks and memory leaks
      if (stream) {
        (stream as MediaStream).getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {}
        });
      }
      if (video) {
        video.srcObject = null;
        video.remove();
      }
      setIsScreenCapturing(false);
    }
  };

  // File & Photo Upload
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const reader = new FileReader();

      if (file.type.startsWith('image/')) {
        reader.onload = (event) => {
          if (event.target?.result) {
            setAttachments((prev) => [
              ...prev,
              {
                name: file.name,
                type: file.type,
                dataUrl: event.target!.result as string,
              },
            ]);
            setActiveTab('chat');
          }
        };
        reader.readAsDataURL(file);
      } else {
        reader.onload = (event) => {
          if (event.target?.result) {
            setAttachments((prev) => [
              ...prev,
              {
                name: file.name,
                type: 'text/plain',
                dataUrl: event.target!.result as string,
              },
            ]);
            setActiveTab('chat');
          }
        };
        reader.readAsText(file);
      }
    }

    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Clipboard Paste (Ctrl+V) for Screenshots
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          const reader = new FileReader();
          reader.onload = (ev) => {
            if (ev.target?.result) {
              setAttachments((prev) => [
                ...prev,
                {
                  name: `screenshot_${Date.now()}.png`,
                  type: file.type,
                  dataUrl: ev.target!.result as string,
                },
              ]);
            }
          };
          reader.readAsDataURL(file);
        }
      }
    }
  }, []);

  const handleSendChat = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if ((!inputMessage.trim() && attachments.length === 0) || isChatLoading) return;
    onSendMessage(inputMessage.trim(), attachments);
    setInputMessage('');
    setAttachments([]);
    setInterimSpeech('');
    if (isRecordingRef.current) {
      stopVoiceRecording(true);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendChat();
    }
  };

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleCopyCode = (code: string, id: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCodeId(id);
    setTimeout(() => setCopiedCodeId(null), 2000);
  };

  const handleApplyCode = (code: string, id: string, blockLang?: string) => {
    if (onApplyCodeToEditor) {
      const targetLang = blockLang || detectCodeLanguage(code, activeFileName, effectiveLanguage);
      onApplyCodeToEditor(code, targetLang);
      setAppliedCodeId(id);
      setTimeout(() => setAppliedCodeId(null), 2500);
    }
  };

  // Dynamic Context-Aware Quick Actions (Zero Hardcoded Line Numbers)
  const starterChips = useMemo(() => {
    const isCleanSlate =
      !activeCode ||
      activeCode.trim() === '' ||
      activeFileName === 'Clean Slate' ||
      fileCount === 0;

    const langName = effectiveLanguage.toUpperCase();
    const fileName = activeFileName || (effectiveLanguage === 'python' ? 'main.py' : effectiveLanguage === 'pseudocode' ? 'main.pseudo' : 'main.cpp');

    if (isCleanSlate) {
      if (effectiveLanguage === 'python') {
        return [
          {
            label: 'Generate a clean Python 3 script',
            prompt: 'Generate an idiomatic PEP 8 Python 3 starter script with main guard, clean function definitions, and helpful comments.',
          },
          {
            label: 'Build a Python algorithms & data structures template',
            prompt: 'Create a Python template with common algorithms, list/dict manipulations, and optimized input/output.',
          },
          {
            label: 'Scaffold a Python OOP class hierarchy',
            prompt: 'Build a clean object-oriented Python class structure with type hints, dataclasses, and inheritance.',
          },
          {
            label: 'Python standard library & debugging tips',
            prompt: 'Explain the most useful Python standard library modules (collections, itertools, math) and debugging best practices.',
          },
        ];
      }

      if (effectiveLanguage === 'pseudocode') {
        return [
          {
            label: 'Generate an auto-tolerant pseudocode template',
            prompt: 'Generate a clean algorithmic pseudocode template with BEGIN, DECLARE, ACCEPT/INPUT, and DISPLAY/OUTPUT.',
          },
          {
            label: 'Build a textbook ACCEPT / DISPLAY algorithm',
            prompt: 'Create a classic CS textbook algorithm solving sum, average, and search using ACCEPT and DISPLAY.',
          },
          {
            label: 'Scaffold Cambridge IGCSE loops & arrays',
            prompt: 'Build an IGCSE-style algorithm with DECLARE, FOR TO NEXT, and array processing.',
          },
          {
            label: 'How do I use the step-by-step visualizer?',
            prompt: 'Explain how to run and step-debug pseudocode in the time-travel memory inspector.',
          },
        ];
      }

      if (effectiveLanguage === 'cpp') {
        return [
          {
            label: 'Generate Modern & Universal C++ template',
            prompt: 'Generate a clean, modern C++ template with concise universal output (e.g. C++23 std::println or lightweight print helper) without verbose std::cout chaining.',
          },
          {
            label: 'Show C++ algorithm with Universal Pseudocode',
            prompt: 'Explain an algorithm with a Universal Pseudocode blueprint side-by-side with its modern C++ implementation.',
          },
          {
            label: 'Fast I/O & data structures template',
            prompt: 'Create a clean, fast algorithm template in C++ with modern STL containers and concise I/O.',
          },
          {
            label: 'Modern C++23 features & clean syntax guide',
            prompt: 'Explain how to write concise modern C++ using <print>, ranges, structured bindings, and auto.',
          },
        ];
      }

      return [
        {
          label: `Generate a ${langName} starter template`,
          prompt: `Generate a clean, modern ${langName} starter template with standard library headers/imports, clean main function, and helpful comments.`,
        },
        {
          label: `Build a ${langName} algorithm template`,
          prompt: `Create a fast I/O algorithm template in ${langName} with core data structures and standard patterns.`,
        },
        {
          label: `Scaffold a ${langName} class / module hierarchy`,
          prompt: `Build an idiomatic modular design in ${langName} adhering to clean architecture.`,
        },
        {
          label: `How do I debug and optimize in ${langName}?`,
          prompt: `Explain best practices for compiling, testing, and debugging ${langName} code.`,
        },
      ];
    }

    const chips: { label: string; prompt: string }[] = [];
    const lines = (activeCode || '').split('\n');
    const lineCount = lines.length;

    // 1. If compiler diagnostics have errors, show exact line and message
    const firstError = diagnostics.find((d) => d.severity === 'error') || diagnostics[0];
    if (firstError) {
      const lineNum = firstError.line || 1;
      const cleanMsg = firstError.message.slice(0, 36);
      chips.push({
        label: `Fix Line ${lineNum}: "${cleanMsg}${firstError.message.length > 36 ? '...' : ''}"`,
        prompt: `Please examine and fix the diagnostic on Line ${lineNum} in ${fileName}: "${firstError.message}". Explain why this failed and provide the full corrected ${langName} code.`,
      });
    }

    // 2. Language-aware action chips (strictly matching requirements):
    chips.push({
      label: `Explain ${fileName} step-by-step`,
      prompt: `Explain the architecture, logic, and step-by-step execution of ${fileName} line-by-line (Lines 1 to ${lineCount}) in ${langName}.`,
    });

    chips.push({
      label: `Optimize ${langName} code for speed & clean style`,
      prompt: `Analyze ${fileName} and provide idiomatic ${langName} refactoring suggestions, performance optimizations, and clean style improvements.`,
    });

    chips.push({
      label: `Check for ${langName} bugs & edge cases`,
      prompt: `Perform an in-depth code quality and bug audit of ${fileName} (Total Lines: ${lineCount}) in ${langName}. Check for logic flaws, off-by-one errors, and unhandled edge cases. Strict instruction: All reported issues must reference valid line numbers between 1 and ${lineCount}.`,
    });

    // 3. Grammar Checker roast chip
    chips.push({
      label: `Roast & Check Grammar in ${fileName}`,
      prompt: `Scan ${fileName} for cursed variable names, typos, and broken comments using Grammar Checker.`,
    });

    return chips;
  }, [activeCode, activeFileName, diagnostics, fileCount, effectiveLanguage]);

  // Helper to parse line citations into interactive Monaco line anchors
  const renderInlineAnchors = (content: string): React.ReactNode => {
    if (!content) return null;
    const anchorTokens = parseLineAnchors(content);
    if (anchorTokens.length === 0 || (anchorTokens.length === 1 && typeof anchorTokens[0] === 'string')) {
      return content;
    }
    return anchorTokens.map((token, idx) => {
      if (typeof token === 'string') {
        return <React.Fragment key={idx}>{token}</React.Fragment>;
      }
      return (
        <button
          key={idx}
          type="button"
          onClick={() => handleJumpToLine(token.startLine, token.endLine)}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-md bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/30 hover:text-white font-mono text-[11px] font-semibold border border-cyan-500/30 transition cursor-pointer select-none active:scale-95 shadow-sm"
          title={`Click to jump to line ${token.startLine} in Monaco editor`}
        >
          <Code2 size={10} className="text-cyan-400" />
          <span>{token.raw}</span>
        </button>
      );
    });
  };

  // Helper to parse and format inline markdown (bold, italic, code, link, strikethrough, line anchors)
  const formatInline = (text: string): React.ReactNode => {
    if (!text) return null;

    // Matches `code`, **bold**, __bold__, ~~strike~~, *italic*, [text](url)
    const regex = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\[[^\]]+\]\([^)]+\)|\*[^*]+\*)/g;
    const parts = text.split(regex);

    if (parts.length === 1) {
      return renderInlineAnchors(text);
    }

    return parts.map((part, index) => {
      if (!part) return null;

      // Inline Code: `code`
      if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
        return (
          <code
            key={index}
            className="px-1.5 py-0.5 mx-0.5 rounded bg-ide-surface/90 text-cyan-600 dark:text-cyan-300 font-mono text-[11px] border border-ide-border"
          >
            {part.slice(1, -1)}
          </code>
        );
      }

      // Bold: **text** or __text__
      if (
        (part.startsWith('**') && part.endsWith('**') && part.length >= 4) ||
        (part.startsWith('__') && part.endsWith('__') && part.length >= 4)
      ) {
        return (
          <strong key={index} className="font-semibold text-ide-text">
            {part.slice(2, -2)}
          </strong>
        );
      }

      // Strikethrough: ~~text~~
      if (part.startsWith('~~') && part.endsWith('~~') && part.length >= 4) {
        return (
          <del key={index} className="line-through text-ide-muted opacity-75">
            {part.slice(2, -2)}
          </del>
        );
      }

      // Italic: *text*
      if (part.startsWith('*') && part.endsWith('*') && part.length >= 2) {
        return (
          <em key={index} className="italic text-ide-text/90">
            {part.slice(1, -1)}
          </em>
        );
      }

      // Link: [text](url)
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
      if (linkMatch) {
        return (
          <a
            key={index}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-cyan-500 dark:text-cyan-400 underline hover:opacity-80 transition"
          >
            {linkMatch[1]}
          </a>
        );
      }

      return <span key={index}>{renderInlineAnchors(part)}</span>;
    });
  };

  // Helper to parse multiline markdown text into rich UI elements (headers, lists, hr, quotes)
  const renderMarkdownLines = (text: string, baseKey: string): React.ReactNode => {
    const lines = text.split('\n');

    return (
      <div key={baseKey} className="space-y-1">
        {lines.map((rawLine, lineIdx) => {
          const line = rawLine.trimEnd();
          const trimmed = line.trim();
          const lineKey = `${baseKey}_ln_${lineIdx}`;

          // Empty line
          if (!trimmed) {
            return <div key={lineKey} className="h-1.5" />;
          }

          // Horizontal divider line (--- or *** or ___)
          if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
            return <hr key={lineKey} className="my-2.5 border-t border-ide-border/60" />;
          }

          // Heading 1 (# ...)
          if (/^#\s+/.test(trimmed)) {
            const headingText = trimmed.replace(/^#\s+/, '');
            return (
              <h1 key={lineKey} className="text-sm font-extrabold text-ide-text mt-3 mb-1 tracking-tight">
                {formatInline(headingText)}
              </h1>
            );
          }

          // Heading 2 (## ...)
          if (/^##\s+/.test(trimmed)) {
            const headingText = trimmed.replace(/^##\s+/, '');
            return (
              <h2 key={lineKey} className="text-xs font-bold text-cyan-600 dark:text-cyan-300 mt-2.5 mb-1 tracking-wide">
                {formatInline(headingText)}
              </h2>
            );
          }

          // Heading 3 (### ...)
          if (/^###\s+/.test(trimmed)) {
            const headingText = trimmed.replace(/^###\s+/, '');
            return (
              <h3 key={lineKey} className="text-xs font-bold text-ide-text mt-2.5 mb-0.5 flex items-center gap-1.5 border-b border-ide-border/30 pb-0.5">
                {formatInline(headingText)}
              </h3>
            );
          }

          // Heading 4+ (#### ...)
          if (/^####+\s+/.test(trimmed)) {
            const headingText = trimmed.replace(/^####+\s+/, '');
            return (
              <h4 key={lineKey} className="text-[11px] font-bold text-ide-muted uppercase tracking-wider mt-2 mb-0.5">
                {formatInline(headingText)}
              </h4>
            );
          }

          // Ordered list item (1. ..., 2. ...)
          const orderedMatch = /^(\d+)\.\s+(.*)$/.exec(trimmed);
          if (orderedMatch) {
            const num = orderedMatch[1];
            const itemText = orderedMatch[2];
            return (
              <div key={lineKey} className="flex items-start gap-2 my-1 pl-1">
                <span className="flex-shrink-0 text-[10px] font-mono font-bold px-1.5 py-0.2 rounded-md bg-ide-surface text-cyan-600 dark:text-cyan-300 border border-ide-border">
                  {num}
                </span>
                <div className="flex-1 min-w-0 leading-relaxed text-xs text-ide-text">
                  {formatInline(itemText)}
                </div>
              </div>
            );
          }

          // Unordered list item (- ... or * ... or • ...)
          const bulletMatch = /^[-*•]\s+(.*)$/.exec(trimmed);
          if (bulletMatch) {
            const itemText = bulletMatch[1];
            return (
              <div key={lineKey} className="flex items-start gap-2 my-1 pl-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 mt-1.5 shrink-0" />
                <div className="flex-1 min-w-0 leading-relaxed text-xs text-ide-text">
                  {formatInline(itemText)}
                </div>
              </div>
            );
          }

          // Blockquote (> ...)
          if (/^>\s*/.test(trimmed)) {
            const quoteText = trimmed.replace(/^>\s*/, '');
            return (
              <blockquote key={lineKey} className="border-l-2 border-cyan-500/50 pl-2.5 my-1 text-ide-muted italic text-xs">
                {formatInline(quoteText)}
              </blockquote>
            );
          }

          // Normal paragraph line
          return (
            <p key={lineKey} className="leading-relaxed text-xs text-ide-text my-0.5">
              {formatInline(line)}
            </p>
          );
        })}
      </div>
    );
  };

  // Helper to render markdown message with interactive code blocks
  const renderMessageContent = (content: string, messageId: string, role: 'user' | 'assistant' | 'system' = 'assistant') => {
    interface TextPart {
      type: 'text';
      value: string;
    }
    interface CodePart {
      type: 'code';
      lang: string;
      code: string;
      id: string;
    }
    type MessagePart = TextPart | CodePart;

    const parts: MessagePart[] = [];
    const codeBlockRegex = /```(?:([a-zA-Z0-9_-]+)\n)?([\s\S]*?)```/g;
    let lastIndex = 0;
    let match;
    let blockCount = 0;

    while ((match = codeBlockRegex.exec(content)) !== null) {
      if (match.index > lastIndex) {
        parts.push({
          type: 'text',
          value: content.slice(lastIndex, match.index),
        });
      }

      const lang = match[1] || 'cpp';
      const code = match[2].trim();
      const codeBlockId = `${messageId}_code_${blockCount++}`;

      parts.push({
        type: 'code',
        lang,
        code,
        id: codeBlockId,
      });

      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < content.length) {
      parts.push({
        type: 'text',
        value: content.slice(lastIndex),
      });
    }

    const isRunnableCode = (codePart: CodePart): boolean => {
      // 1. NEVER render "Apply to Editor" on user chat messages
      if (role !== 'assistant') return false;

      // 2. Reject non-code output languages
      const nonCodeLangs = ['text', 'txt', 'error', 'output', 'terminal', 'sh', 'bash', 'log', 'diagnostics', 'json:action'];
      if (nonCodeLangs.includes(codePart.lang.toLowerCase())) return false;

      const trimmed = codePart.code.trim();
      const lines = trimmed.split('\n');

      // 3. Reject single-line error outputs / diagnostic traces
      if (lines.length === 1) {
        if (/^(expected|error|warning|line\s+\d+|undefined|cannot|failed|terminated)/i.test(trimmed)) {
          return false;
        }
        if (trimmed.length < 15 && !trimmed.includes('=') && !trimmed.includes('(')) {
          return false;
        }
      }

      return true;
    };

    return (
      <div className="space-y-2 select-text font-sans">
        {parts.map((p, idx) => {
          if (p.type === 'text') {
            return renderMarkdownLines(p.value, `${messageId}_text_${idx}`);
          }

          const codePart = p as CodePart;
          const isCopied = copiedCodeId === codePart.id;
          const isApplied = appliedCodeId === codePart.id;
          const canApply = isRunnableCode(codePart);

          return (
            <div
              key={idx}
              className="my-2 rounded-xl overflow-hidden border border-cyan-500/30 bg-[#03060c] shadow-lg font-mono text-xs"
            >
              {/* Code Block Header */}
              <div className="flex items-center justify-between px-3 py-1.5 bg-white/[0.04] border-b border-white/[0.08] text-[11px]">
                <span className="text-cyan-300 font-bold uppercase tracking-wider flex items-center gap-1.5">
                  <Code2 size={12} className="text-cyan-400" />
                  {codePart.lang}
                </span>

                <div className="flex items-center gap-1.5">
                  {/* Copy Button */}
                  <button
                    onClick={() => handleCopyCode(codePart.code, codePart.id)}
                    className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#cbd5e1] hover:text-white transition text-[10px]"
                    title="Copy code to clipboard"
                  >
                    {isCopied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                    <span>{isCopied ? 'Copied' : 'Copy'}</span>
                  </button>

                  {/* 1-Click Apply to Editor Button (Assistant messages ONLY) */}
                  {onApplyCodeToEditor && canApply && (
                    <button
                      onClick={() => handleApplyCode(codePart.code, codePart.id, codePart.lang)}
                      className={`flex items-center gap-1 px-2.5 py-0.5 rounded-lg font-semibold transition text-[10px] shadow-sm ${
                        isApplied
                          ? 'bg-emerald-500/30 text-emerald-200 border border-emerald-400/50'
                          : 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border border-white/10 dark:border-zinc-200 hover:opacity-90 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)] active:scale-95'
                      }`}
                      title={`Apply this ${codePart.lang || effectiveLanguage} code directly into Monaco editor`}
                    >
                      <Zap size={11} className={isApplied ? 'text-emerald-300' : 'text-cyan-400 dark:text-cyan-600'} />
                      <span>{isApplied ? 'Applied ✓' : 'Apply to Editor'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Code Body */}
              <pre className="p-3 text-[11px] text-[#e2e8f0] overflow-x-auto leading-relaxed font-mono">
                {codePart.code}
              </pre>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div
      onPaste={handlePaste}
      className="flex flex-col h-full w-full min-w-0 shrink-0 bg-ide-surface/95 border-l border-ide-border select-none text-xs font-sans text-ide-text relative overflow-hidden"
    >
      {/* 1. TOP HEADER: Single Unified Header Row */}
      <div className="flex items-center justify-between px-2 sm:px-3 py-1.5 border-b border-ide-border bg-ide-header/90 backdrop-blur-md flex-shrink-0 gap-1 min-w-0">
        {/* Left: Clean 3-Tab Segmented Pill Switcher (Framer Motion Spring Physics) */}
        <div className="relative flex items-center p-0.5 rounded-lg bg-ide-bg border border-ide-border text-[11px] overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => {
              setActiveTab('chat');
              playBubblePop();
            }}
            className={`relative z-10 flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-md font-medium transition-colors shrink-0 ${
              activeTab === 'chat'
                ? 'text-ide-text font-semibold'
                : 'text-ide-muted hover:text-ide-text'
            }`}
          >
            {activeTab === 'chat' && (
              <motion.div
                layoutId="agent-mode-active"
                className="absolute inset-0 bg-ide-surface rounded-md shadow-xs border border-ide-border"
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              />
            )}
            <span className="relative z-10 flex items-center gap-1.5">
              <MessageSquare size={13} strokeWidth={1.5} className="shrink-0" />
              <span>Copilot</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('doctor');
              playBubblePop();
            }}
            className={`relative z-10 flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-md font-medium transition-colors shrink-0 ${
              activeTab === 'doctor'
                ? 'text-cyan-400 font-semibold'
                : 'text-ide-muted hover:text-ide-text'
            }`}
          >
            {activeTab === 'doctor' && (
              <motion.div
                layoutId="agent-mode-active"
                className="absolute inset-0 bg-ide-surface rounded-md shadow-xs border border-ide-border"
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              />
            )}
            <span className="relative z-10 flex items-center gap-1 sm:gap-1.5">
              <Stethoscope size={13} strokeWidth={1.5} className="shrink-0" />
              <span><span className="hidden sm:inline">Code </span>Doctor</span>
              {totalIssues > 0 && (
                <span className="ml-0.5 sm:ml-1 px-1.5 py-0.2 rounded-full text-[9px] bg-red-500 text-white font-mono font-bold animate-pulse">
                  {totalIssues}
                </span>
              )}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('grammar');
              playBubblePop();
            }}
            className={`relative z-10 flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-md font-medium transition-colors shrink-0 ${
              activeTab === 'grammar'
                ? 'text-amber-400 font-semibold'
                : 'text-ide-muted hover:text-ide-text'
            }`}
            title="Grammar Roast: Scan code for cursed variable names, typos & broken English"
          >
            {activeTab === 'grammar' && (
              <motion.div
                layoutId="agent-mode-active"
                className="absolute inset-0 bg-ide-surface rounded-md shadow-xs border border-ide-border"
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              />
            )}
            <span className="relative z-10 flex items-center gap-1 sm:gap-1.5">
              <Sparkles size={13} strokeWidth={1.5} className="shrink-0" />
              <span><span className="hidden sm:inline">Grammar </span>Roast</span>
              {grammarResult && grammarResult.items.length > 0 && (
                <span className="ml-0.5 sm:ml-1 px-1.5 py-0.2 rounded-full text-[9px] bg-amber-500 text-black font-mono font-bold">
                  {grammarResult.items.length}
                </span>
              )}
            </span>
          </button>
        </div>

        {/* Right: ONLY 2 Icon Buttons: Clear Chat (🗑️) and Minimize Panel (➖) */}
        <div className="flex items-center gap-0.5">
          {/* Clear Chat */}
          <button
            type="button"
            onClick={() => {
              if (onClearChat) {
                onClearChat();
              }
            }}
            title="Clear Chat"
            className="p-1.5 rounded-md text-ide-muted hover:text-ide-text hover:bg-ide-hover transition-colors"
            aria-label="Clear Chat"
          >
            <Trash2 size={14} />
          </button>

          {/* Minimize / Collapse Panel */}
          {(onMinimize || onClose) && (
            <button
              type="button"
              onClick={onMinimize || onClose}
              title="Minimize Panel"
              className="p-1.5 rounded-md text-ide-muted hover:text-ide-text hover:bg-ide-hover transition-colors"
              aria-label="Minimize Panel"
            >
              <Minus size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Live Voice Active Banner */}
      {isLiveVoiceActive && (
        <div className="px-3 py-1.5 bg-ide-surface/90 border-b border-cyan-500/30 flex items-center justify-between backdrop-blur-md flex-shrink-0">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
            <span className="text-[11px] font-bold text-white tracking-wide">
              Gemini Live Voice Active
            </span>
          </div>
          <button
            onClick={onToggleLiveVoice}
            className="text-[10px] text-cyan-300 hover:text-white font-mono px-2 py-0.5 rounded bg-cyan-500/20"
          >
            End
          </button>
        </div>
      )}

      {/* Single Compact Context Bar with Thread Switcher & Dynamic Thinking Router */}
      <div className="text-[11px] text-ide-muted flex items-center justify-between px-3 py-1.5 border-b border-ide-border bg-ide-surface/40 flex-shrink-0 gap-2">
        {/* Left: Thread Button & Add Thread */}
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => setIsThreadDrawerOpen(!isThreadDrawerOpen)}
            className={`flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-mono transition border ${
              isThreadDrawerOpen
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                : 'bg-white/[0.04] text-[#94a3b8] hover:text-white border-white/[0.08]'
            }`}
            title="Switch or manage conversation threads"
          >
            <History size={12} className="text-cyan-400 shrink-0" />
            <span className="truncate max-w-[110px] sm:max-w-[150px]">
              {threads.find((t) => t.id === activeThreadId)?.title || 'Threads'}
            </span>
            <span className="px-1 py-0.2 rounded-full bg-cyan-500/20 text-cyan-300 text-[9px] shrink-0 font-bold">
              {threads.length || 1}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onCreateThread?.('New Conversation', 'general')}
            className="p-1 rounded-md text-[#94a3b8] hover:text-white hover:bg-white/[0.08] transition border border-white/[0.06]"
            title="Create new conversation thread (+)"
          >
            <Plus size={12} />
          </button>
        </div>

        {/* Right: Thinking Level Override (Fast / Balanced / Deep) */}
        <div className="flex items-center gap-1 shrink-0">
          <div className="flex items-center bg-black/40 p-0.5 rounded-lg border border-white/[0.08] text-[9px] font-mono">
            {(['LOW', 'MEDIUM', 'HIGH'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => onUpdateThinkingLevel?.(lvl)}
                className={`px-1.5 py-0.5 rounded transition ${
                  thinkingLevelOverride === lvl
                    ? 'bg-cyan-500/30 text-cyan-300 font-bold border border-cyan-500/40 shadow-xs'
                    : 'text-[#64748b] hover:text-[#94a3b8]'
                }`}
                title={
                  lvl === 'LOW'
                    ? 'Fast (LOW): Sub-second speed for facts & casual Q&A'
                    : lvl === 'MEDIUM'
                    ? 'Balanced (MEDIUM): Standard coding, multimodal & explanations'
                    : 'Deep (HIGH): Deep reasoning, complex derivations & debugging'
                }
              >
                {lvl === 'LOW' ? '⚡ Fast' : lvl === 'MEDIUM' ? '⚖️ Bal' : '🧠 Deep'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 2. TAB 1: AI COPILOT CHAT (Full height scrollable messages + pinned bottom composer) */}
      {activeTab === 'chat' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden relative">
          {/* Thread Drawer Overlay */}
          {isThreadDrawerOpen && (
            <div className="absolute inset-0 z-30 bg-black/90 backdrop-blur-md flex flex-col p-3 animate-in fade-in duration-150">
              <div className="flex items-center justify-between pb-2 border-b border-white/[0.1]">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <History size={14} className="text-cyan-400" />
                  <span>Conversations ({threads.length})</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onCreateThread?.('New Conversation', 'general');
                      setIsThreadDrawerOpen(false);
                    }}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-medium transition active:scale-95"
                  >
                    <Plus size={12} />
                    <span>New</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsThreadDrawerOpen(false)}
                    className="p-1 rounded-lg text-[#64748b] hover:text-white hover:bg-white/[0.08]"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>

              {/* Search filter */}
              <div className="my-2 relative">
                <Search size={12} className="absolute left-2.5 top-2.5 text-[#64748b]" />
                <input
                  type="text"
                  value={threadSearchQuery}
                  onChange={(e) => setThreadSearchQuery(e.target.value)}
                  placeholder="Search threads..."
                  className="w-full pl-7 pr-3 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-white placeholder-[#64748b] focus:outline-none focus:border-cyan-400/50 font-sans"
                />
              </div>

              {/* Thread list */}
              <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
                {threads
                  .filter((t) => !threadSearchQuery || t.title.toLowerCase().includes(threadSearchQuery.toLowerCase()))
                  .map((t) => {
                    const isActive = t.id === activeThreadId;
                    return (
                      <div
                        key={t.id}
                        onClick={() => {
                          onSwitchThread?.(t.id);
                          setIsThreadDrawerOpen(false);
                        }}
                        className={`group p-2.5 rounded-xl border transition flex items-center justify-between cursor-pointer ${
                          isActive
                            ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200 shadow-sm'
                            : 'bg-white/[0.02] border-white/[0.06] text-[#cbd5e1] hover:bg-white/[0.05] hover:border-white/[0.12]'
                        }`}
                      >
                        <div className="min-w-0 flex-1 pr-2">
                          <div className="text-xs font-medium truncate flex items-center gap-1.5">
                            {isActive && <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" />}
                            <span className="truncate">{t.title}</span>
                          </div>
                          <div className="text-[10px] text-[#64748b] font-mono mt-0.5 flex items-center gap-2">
                            <span>{new Date(t.updatedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
                            <span>·</span>
                            <span>{t.messages.length} msg{t.messages.length === 1 ? '' : 's'}</span>
                          </div>
                        </div>

                        {threads.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteThread?.(t.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg hover:bg-red-500/20 text-[#64748b] hover:text-red-400 transition"
                            title="Delete thread"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
          {/* Remote Control Autonomous Status Banner (Admin Only) */}
          {isAdmin && isRemoteControlActive && (
            <div className="shrink-0 px-3 py-1.5 mx-3 mt-2 rounded-xl bg-ide-surface/90 border border-cyan-500/30 text-[11px] font-mono text-ide-text flex items-center justify-between gap-2 shadow-sm backdrop-blur-md">
              <div className="flex items-center gap-2 min-w-0">
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-500"></span>
                </span>
                <span className="font-semibold text-cyan-400 shrink-0">Remote Control:</span>
                <span className="text-ide-muted truncate">
                  {remoteControlStatus === 'analyzing'
                    ? 'Analyzing...'
                    : remoteControlStatus === 'editing'
                    ? `Editing ${remoteTargetFile || 'code'}...`
                    : remoteControlStatus === 'compiling'
                    ? 'Compiling & Verifying...'
                    : remoteControlStatus === 'auto_healing'
                    ? 'Auto-Healing (1/1)...'
                    : 'Idle'}
                </span>
              </div>
              <button
                type="button"
                onClick={onStopRemoteControl}
                className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-[10px] font-sans font-medium transition active:scale-95 shrink-0"
                title="Immediately abort AI Remote Control actions"
              >
                <Square size={10} className="fill-red-400 text-red-400" />
                <span>Stop</span>
              </button>
            </div>
          )}
          {/* Scrollable Message Stream */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {chatMessages.length === 0 ? (
              <div className="space-y-4 py-4">
                {/* Welcome Card */}
                <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/[0.08] text-center space-y-2">
                  <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/25 flex items-center justify-center text-cyan-400 mx-auto">
                    <Bot size={20} />
                  </div>
                  <h3 className="font-semibold text-xs text-white">
                    Polyglot AI Copilot ({effectiveLanguage.toUpperCase()})
                  </h3>
                  <p className="text-[11px] text-[#94a3b8] leading-relaxed">
                    Ask questions, get 1-click editor fixes, upload error screenshots, or dictate using the mic.
                  </p>
                </div>

                {/* 4 Clickable Starter Chips */}
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold text-[#64748b] uppercase tracking-wider px-1">
                    Suggested Quick Actions
                  </div>
                  {starterChips.map((chip, idx) => (
                    <button
                      key={idx}
                      onClick={() => onSendMessage(chip.prompt)}
                      className="w-full text-left p-2.5 rounded-xl bg-white/[0.02] hover:bg-white/[0.06] border border-white/[0.06] hover:border-cyan-400/40 text-xs text-[#cbd5e1] hover:text-white transition flex items-center justify-between group shadow-sm"
                    >
                      <span className="truncate pr-2">{chip.label}</span>
                      <ArrowRight size={12} className="opacity-0 group-hover:opacity-100 text-cyan-400 flex-shrink-0 transition" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              chatMessages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[92%] p-3.5 rounded-2xl text-xs leading-relaxed ${
                        isUser
                          ? 'bg-cyan-600/90 text-white shadow-sm border border-cyan-500/30'
                          : 'bg-white/[0.035] border border-white/[0.08] text-[#e2e8f0] shadow-sm'
                      }`}
                    >
                      {/* Attached images preview */}
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-2 mb-2">
                          {msg.attachments.map((att, i) => (
                            <div key={i} className="relative rounded-lg overflow-hidden border border-white/20">
                              {att.type.startsWith('image/') ? (
                                <img
                                  src={att.dataUrl}
                                  alt={att.name}
                                  className="max-h-36 max-w-xs object-cover rounded-lg"
                                />
                              ) : (
                                <div className="px-2.5 py-1.5 bg-black/40 text-[10px] font-mono text-cyan-300 flex items-center gap-1.5 rounded-lg border border-cyan-500/30">
                                  <Code2 size={13} className="text-cyan-400 shrink-0" />
                                  <span className="font-semibold">{att.name}</span>
                                  <span className="text-[9px] text-white/50">(Direct Code Context)</span>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Tool Call Notification */}
                      {msg.toolCall && (
                        <div className="mb-2 p-2 rounded-xl bg-ide-surface/80 border border-cyan-500/30 text-[11px] font-mono text-ide-text flex items-center gap-1.5">
                          <Bot size={13} className="text-cyan-400 flex-shrink-0" />
                          <span className="truncate">Action: {msg.toolCall.name}</span>
                        </div>
                      )}

                      {/* Message Content with Gemini-Style Progressive Thinking & Silent Payload Interceptor */}
                      {(() => {
                        const parsed = parseStreamPayload(msg.content, msg.role);
                        const hasThinking = Boolean(parsed.thinking && parsed.thinking.trim());
                        const isThinkingOpen = !parsed.isThinkingDone || Boolean(expandedThinking[msg.id]);

                        return (
                          <>
                            {/* 1. Progressive Thinking Accordion */}
                            {hasThinking && (
                              <div className="mb-2.5 rounded-xl border border-white/[0.08] bg-black/30 overflow-hidden transition-all duration-200">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedThinking((prev) => ({ ...prev, [msg.id]: !isThinkingOpen }))
                                  }
                                  className="w-full flex items-center justify-between px-2.5 py-1.5 text-[11px] font-mono text-[#94a3b8] hover:text-white hover:bg-white/[0.04] transition select-none"
                                >
                                  <div className="flex items-center gap-1.5">
                                    {!parsed.isThinkingDone ? (
                                      <Sparkles size={12} className="text-purple-400 animate-spin" />
                                    ) : (
                                      <Sparkles size={12} className="text-cyan-400" />
                                    )}
                                    <span
                                      className={
                                        !parsed.isThinkingDone
                                          ? 'text-purple-300 font-medium animate-pulse'
                                          : 'text-[#94a3b8]'
                                      }
                                    >
                                      {!parsed.isThinkingDone
                                        ? 'Thinking...'
                                        : isThinkingOpen
                                        ? 'Hide thinking'
                                        : 'Show thinking'}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 text-[10px] text-[#64748b]">
                                    {isThinkingOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                  </div>
                                </button>
                                {isThinkingOpen && (
                                  <div className="px-3 py-2 border-t border-white/[0.06] bg-black/40 text-[11px] font-mono text-[#94a3b8] italic leading-relaxed whitespace-pre-wrap max-h-60 overflow-y-auto">
                                    {parsed.thinking}
                                    {!parsed.isThinkingDone && (
                                      <span className="inline-block w-1.5 h-3 ml-1 bg-purple-400 animate-pulse" />
                                    )}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* 2. Clean Explanation (Markdown with code blocks) */}
                            {renderMessageContent(parsed.explanation, msg.id, msg.role)}

                            {/* 3. Silent Intercepted Code Patch Action Pill */}
                            {parsed.codePatch && parsed.codePatch.replacementCode && (
                              <div className="mt-2.5 pt-2 border-t border-white/[0.08] flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-[#94a3b8] font-mono truncate">
                                  <FileCode size={12} className="text-cyan-400 shrink-0" />
                                  <span className="truncate">{parsed.codePatch.fileName || activeFileName || 'Code Patch'}</span>
                                  {parsed.codePatch.startLine ? (
                                    <span className="text-[#64748b] shrink-0">
                                      (Lines {parsed.codePatch.startLine}-{parsed.codePatch.endLine})
                                    </span>
                                  ) : null}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (onApplyCodeToEditor && parsed.codePatch?.replacementCode) {
                                      onApplyCodeToEditor(parsed.codePatch.replacementCode, effectiveLanguage);
                                      toast.success('Patch applied to editor!');
                                    }
                                  }}
                                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border border-white/10 dark:border-zinc-200 hover:opacity-90 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)] font-medium text-[10px] shrink-0 transition active:scale-95"
                                >
                                  <Zap size={11} className="text-cyan-400 dark:text-cyan-600" />
                                  <span>Fix Code / Apply</span>
                                </button>
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>

                    <span className="text-[9px] text-[#64748b] mt-1 px-1 font-mono">
                      {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                );
              })
            )}

            {isChatLoading && (
              <div className="flex items-center gap-2 text-cyan-400 text-xs py-2 px-1">
                <Sparkles size={14} className="animate-spin text-cyan-400" />
                <span className="text-ide-muted">AI is thinking &amp; analyzing {activeLanguageName} context...</span>
              </div>
            )}
            <div ref={chatBottomRef} />
          </div>

          {/* 3. PINNED BOTTOM PROMPT COMPOSER */}
          <div className="shrink-0 border-t border-white/[0.1] p-3 bg-[#0c121e]/90 backdrop-blur-xl space-y-2">
            {/* Context Pill Bar */}
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none text-[10px] font-mono">
              <span className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.04] text-[#94a3b8] border border-white/[0.06] flex-shrink-0">
                <FileCode size={11} className="text-cyan-400" />
                {activeFileName || 'No file open'}
              </span>

              {diagnostics.length > 0 && (
                <span className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-500/15 text-red-300 border border-red-500/30 flex-shrink-0">
                  <AlertTriangle size={11} />
                  {diagnostics.length} Diagnostic{diagnostics.length > 1 ? 's' : ''} Attached
                </span>
              )}

              {isRemoteControlGranted && (
                <span className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-300 border border-purple-500/30 flex-shrink-0">
                  <Bot size={11} />
                  Takeover Active
                </span>
              )}
            </div>

            {/* Staged Attachments Thumbnails */}
            {attachments.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto py-1">
                {attachments.map((att, i) => (
                  <div
                    key={i}
                    className="relative group rounded-xl border border-cyan-500/40 overflow-hidden flex-shrink-0 bg-black/60"
                  >
                    {att.type.startsWith('image/') ? (
                      <img src={att.dataUrl} alt={att.name} className="w-12 h-12 object-cover" />
                    ) : (
                      <div className="w-12 h-12 flex flex-col items-center justify-center font-mono text-[8px] text-cyan-300 p-1 text-center truncate bg-cyan-950/40">
                        <Code2 size={16} className="text-cyan-400 mb-0.5" />
                        <span className="truncate max-w-[42px]">{att.name.replace('_context.json', '')}</span>
                      </div>
                    )}
                    <button
                      onClick={() => removeAttachment(i)}
                      className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-red-600 text-white flex items-center justify-center opacity-80 hover:opacity-100 transition"
                    >
                      <X size={10} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Live Recording / Dictation Indicator */}
            {isRecording && (
              <div className="px-3 py-1.5 bg-red-950/60 border border-red-500/40 rounded-xl text-[11px] text-red-200 flex items-center justify-between gap-2 shadow-lg backdrop-blur-md">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="relative flex h-2 w-2 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span>
                  </span>
                  <span className="font-mono font-medium text-red-300 shrink-0">
                    REC {Math.floor(recordingDuration / 60)}:{String(recordingDuration % 60).padStart(2, '0')}
                  </span>
                  {interimSpeech ? (
                    <span className="text-white/80 italic truncate">"{interimSpeech}"</span>
                  ) : (
                    <span className="text-red-200/70 text-[10px] hidden xs:inline truncate">
                      Listening... Click mic or release to stop
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] text-red-300/60 hidden sm:inline">
                    Click mic or release
                  </span>
                  <button
                    type="button"
                    onClick={() => stopVoiceRecording(true)}
                    className="text-red-300 hover:text-white hover:bg-red-500/30 rounded px-1.5 py-0.5 text-[10px] font-sans transition"
                    title="Cancel recording"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Transcribing Indicator */}
            {isTranscribing && (
              <div className="px-3 py-1.5 bg-blue-950/60 border border-blue-500/40 rounded-xl text-[11px] text-blue-200 flex items-center gap-2 shadow-lg backdrop-blur-md animate-pulse">
                <Sparkles size={13} className="text-blue-400 animate-spin" />
                <span className="font-mono">Transcribing audio with Gemini AI...</span>
              </div>
            )}

            {/* Multimodal Action Toolbar + Textarea */}
            <div className="relative rounded-2xl bg-[#050811] border border-white/[0.12] focus-within:border-cyan-400/60 transition shadow-inner">
              {/* Hidden file input */}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.cpp,.h,.hpp,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />

              <textarea
                ref={textareaRef}
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                onKeyDown={handleKeyDown}
                rows={2}
                placeholder={
                  isTranscribing
                    ? 'Transcribing speech with Gemini AI...'
                    : isRecording
                    ? 'Listening to microphone... (Click mic to stop)'
                    : `Ask AI anything about your ${activeLanguageName} code, errors, or upload a screenshot... (Enter to send, Shift+Enter for newline)`
                }
                className="w-full px-3 py-2 bg-transparent text-xs text-white placeholder-[#64748b] focus:outline-none resize-none font-sans"
              />

              {/* Bottom bar inside composer */}
              <div className="flex items-center justify-between px-2 sm:px-2.5 py-1.5 border-t border-white/[0.06] bg-black/20 gap-1.5 min-w-0">
                <div className="flex items-center gap-0.5 sm:gap-1 overflow-x-auto no-scrollbar min-w-0">
                  {/* Upload photo / file */}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title={`Upload screenshot or ${activeLanguageName} file (Ctrl+V supported)`}
                    className="p-1.5 rounded-lg text-[#94a3b8] hover:text-white hover:bg-white/[0.08] transition"
                  >
                    <Paperclip size={14} />
                  </button>

                  {/* Share Code Context (Decoupled direct Monaco text/JSON - zero OCR) */}
                  <button
                    type="button"
                    onClick={handleShareCodeContext}
                    title="Share Code & Terminal Context with AI (Direct Monaco text/JSON, bypasses OCR)"
                    className="p-1.5 rounded-lg text-[#94a3b8] hover:text-cyan-300 hover:bg-cyan-500/10 transition"
                  >
                    <Code2 size={14} />
                  </button>

                  {/* Visual Tab Capture (Full-resolution snapshot with settle delay) */}
                  <button
                    type="button"
                    onClick={handleCaptureScreen}
                    disabled={isScreenCapturing}
                    title={
                      isScreenCapturing
                        ? 'Capturing screen (settling backdrop)...'
                        : 'Capture Visual Screen / Tab (Visual Screenshot)'
                    }
                    className={`p-1.5 rounded-lg transition relative ${
                      isScreenCapturing
                        ? 'text-cyan-400 bg-cyan-500/20 border border-cyan-500/40'
                        : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.08]'
                    }`}
                  >
                    {isScreenCapturing ? (
                      <Loader2 size={14} className="animate-spin text-cyan-400" />
                    ) : (
                      <ScreenShare size={14} />
                    )}
                  </button>

                  {/* Voice dictation: supports both Click-to-Toggle and Hold-to-Talk */}
                  <button
                    type="button"
                    onMouseDown={handleMicMouseDown}
                    onMouseUp={handleMicMouseUp}
                    onMouseLeave={handleMicMouseLeave}
                    onTouchStart={handleMicTouchStart}
                    onTouchEnd={handleMicTouchEnd}
                    onClick={handleMicClick}
                    disabled={isTranscribing}
                    title={
                      isTranscribing
                        ? 'Transcribing audio with Gemini...'
                        : isRecording
                        ? 'Click or release to stop and transcribe'
                        : 'Click or hold to speak (Dictate prompt)'
                    }
                    className={`p-1.5 rounded-lg transition relative ${
                      isTranscribing
                        ? 'text-blue-400 bg-blue-500/20 animate-spin border border-blue-500/40'
                        : isRecording
                        ? 'text-red-400 bg-red-500/20 animate-pulse border border-red-500/50 shadow-[0_0_12px_rgba(239,68,68,0.4)]'
                        : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.08]'
                    }`}
                  >
                    {isTranscribing ? (
                      <Sparkles size={14} className="animate-spin" />
                    ) : isRecording ? (
                      <MicOff size={14} />
                    ) : (
                      <Mic size={14} />
                    )}
                  </button>

                  {/* Autonomous remote control toggle (Admin Only) */}
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={onToggleRemoteControl || (isRemoteControlGranted ? onRevokeRemoteControl : onRequestRemoteControl)}
                      title={isRemoteControlActive ? 'Disable Autonomous AI Remote Control' : 'Enable Autonomous AI Remote Control'}
                      className={`p-1.5 rounded-lg text-[10px] font-mono flex items-center gap-1.5 transition ${
                        isRemoteControlActive
                          ? 'text-emerald-300 bg-emerald-500/20 border border-emerald-500/40 shadow-[0_0_10px_rgba(16,185,129,0.25)]'
                          : 'text-[#64748b] hover:text-[#94a3b8] hover:bg-white/[0.04]'
                      }`}
                    >
                      <Bot size={13} className={isRemoteControlActive ? 'text-emerald-400' : ''} />
                      <span className="hidden sm:inline font-sans text-[10px] font-medium">
                        {isRemoteControlActive ? 'Remote ON' : 'Remote'}
                      </span>
                    </button>
                  )}
                </div>

                {/* Send / Stop Button */}
                {isChatLoading && onStopStreaming ? (
                  <button
                    type="button"
                    onClick={onStopStreaming}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-medium text-xs transition shadow-sm active:scale-95 shrink-0"
                    title="Stop AI generation"
                  >
                    <Square size={12} className="fill-white" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSendChat()}
                    disabled={(!inputMessage.trim() && attachments.length === 0) || isChatLoading}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-medium text-xs disabled:opacity-40 disabled:cursor-not-allowed transition shadow-sm active:scale-95 shrink-0"
                  >
                    <span>Send</span>
                    <Send size={12} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. TAB 2: CODE DOCTOR (Directly synchronized with compiler diagnostics) */}
      {activeTab === 'doctor' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* Status Banner */}
          <div className="p-3 rounded-2xl bg-white/[0.02] border border-white/[0.08] flex items-center justify-between">
            <div>
              <span className="text-xs font-semibold text-white">Diagnostic Auditor</span>
              <p className="text-[11px] text-[#94a3b8]">
                {totalIssues === 0
                  ? 'All compiler passes clean'
                  : `${totalIssues} issue${totalIssues > 1 ? 's' : ''} detected in active code`}
              </p>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                totalIssues === 0
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-red-500/15 text-red-300 border border-red-500/30'
              }`}
            >
              {totalIssues === 0 ? 'CLEAN' : `${totalIssues} ISSUES`}
            </span>
          </div>

          {/* Condition A: Clean Introspective Pass ONLY if NO diagnostics and NO bugReports */}
          {totalIssues === 0 && !isAnalyzing ? (
            <div className="flex flex-col items-center justify-center py-12 text-center p-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 mb-3">
                <Check size={22} />
              </div>
              <h3 className="font-semibold text-xs text-white">Clean Introspective Pass</h3>
              <p className="text-[11px] text-[#94a3b8] mt-1 max-w-xs leading-relaxed">
                No syntax errors, uninitialized variables, array bounds violations, or memory leaks detected.
              </p>
            </div>
          ) : (
            <>
              {/* SECTION A: Direct Compiler / Analyzer Diagnostics */}
              {diagnostics.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[10px] font-semibold text-[#64748b] uppercase tracking-wider px-1">
                    Compiler Diagnostics ({diagnostics.length})
                  </div>
                  {diagnostics.map((diag, i) => {
                    const isErr = diag.severity === 'error';
                    return (
                      <div
                        key={`diag_${i}`}
                        className={`p-3.5 rounded-2xl border transition ${
                          isErr
                            ? 'bg-red-950/20 border-red-500/30'
                            : 'bg-amber-950/20 border-amber-500/30'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-2">
                            {isErr ? (
                              <ShieldAlert size={14} className="text-red-400 flex-shrink-0" />
                            ) : (
                              <AlertTriangle size={14} className="text-amber-400 flex-shrink-0" />
                            )}
                            <span className="font-semibold text-xs text-white">
                              {diag.ruleId || (isErr ? 'Error' : 'Warning')}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/[0.06] text-[#94a3b8] flex-shrink-0">
                            Line {diag.line}, Col {diag.column}
                          </span>
                        </div>

                        <p className="text-xs text-[#cbd5e1] leading-relaxed mb-2 font-mono">
                          {diag.message}
                        </p>

                        {diag.suggestedFix && (
                          <div className="mb-2 p-2 rounded-xl bg-cyan-950/30 border border-cyan-500/20 text-[11px] font-mono text-cyan-200">
                            <span className="font-semibold text-cyan-300">Fix:</span> {diag.suggestedFix}
                          </div>
                        )}

                        {/* Action buttons */}
                        <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
                          <button
                            onClick={() => {
                              setActiveTab('chat');
                              onSendMessage(
                                `Please explain why Line ${diag.line} produces '${diag.message}' and show me the full corrected ${activeLanguageName} code block.`
                              );
                            }}
                            className="text-[11px] text-cyan-400 hover:text-cyan-300 flex items-center gap-1 font-medium transition"
                          >
                            <MessageSquare size={12} />
                            <span>Ask AI Why</span>
                          </button>

                          {onApplyDiagnosticFix && (
                            <button
                              onClick={() => onApplyDiagnosticFix(diag)}
                              className="flex items-center gap-1 px-3 py-1 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border border-white/10 dark:border-zinc-200 hover:opacity-90 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)] font-medium text-[11px] transition active:scale-95"
                            >
                              <Wand2 size={11} />
                              <span>1-Click AI Fix</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* SECTION B: Deep AI Bug Reports */}
              {bugReports.length > 0 && (
                <div className="space-y-2 pt-2">
                  <div className="text-[10px] font-semibold text-[#64748b] uppercase tracking-wider px-1">
                    Introspective Hazards ({bugReports.length})
                  </div>
                  {bugReports.map((report) => {
                    const isSelected = selectedBugReportId === report.id;
                    const isCritical = report.severity === 'critical';

                    return (
                      <div
                        key={report.id}
                        onClick={() => onSelectBugReport(isSelected ? null : report)}
                        className={`p-3.5 rounded-2xl border transition-all duration-200 cursor-pointer ${
                          isSelected
                            ? 'bg-cyan-950/20 border-cyan-500/50 shadow-sm'
                            : isCritical
                            ? 'bg-red-950/20 border-red-500/30 hover:border-red-500/50'
                            : 'bg-white/[0.02] border-white/[0.08] hover:border-white/[0.15]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-2">
                            {isCritical ? (
                              <ShieldAlert size={14} className="text-red-400 flex-shrink-0" />
                            ) : (
                              <AlertTriangle size={14} className="text-amber-400 flex-shrink-0" />
                            )}
                            <span className="font-semibold text-xs text-white leading-tight">
                              {report.title}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/[0.06] text-[#94a3b8] flex-shrink-0">
                            L{report.lineStart}
                            {report.lineEnd !== report.lineStart ? `-L${report.lineEnd}` : ''}
                          </span>
                        </div>

                        <div className="text-[11px] text-[#94a3b8] leading-relaxed mb-2.5">
                          {formatInline(report.explanation)}
                        </div>

                        <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
                          <span className="text-[10px] text-cyan-300 font-mono truncate">
                            {formatInline(report.suggestion)}
                          </span>

                          {report.replacementCode && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onApplyFix(report);
                              }}
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border border-white/10 dark:border-zinc-200 hover:opacity-90 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)] font-medium text-[11px] transition flex-shrink-0 cursor-pointer active:scale-95"
                            >
                              <Wand2 size={12} />
                              <span>Apply Fix</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* 4. TAB 3: GRAMMAR ROAST (Specialized scan for cursed variables, typos & broken English) */}
      {activeTab === 'grammar' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3 custom-scrollbar">
          {/* Header Action Bar */}
          <div className="flex items-center justify-between p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 backdrop-blur-md">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <Sparkles size={16} />
              </div>
              <div>
                <h4 className="font-semibold text-xs text-amber-200">
                  Grammar Roast
                </h4>
                <p className="text-[10px] text-ide-muted">
                  Scans for cursed variable names, typos & broken phrasing in {effectiveLanguage.toUpperCase()}
                </p>
              </div>
            </div>
            {onTriggerGrammarCheck && (
              <button
                onClick={onTriggerGrammarCheck}
                disabled={isGrammarChecking}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-medium text-xs transition shadow-sm active:scale-95 disabled:opacity-50"
              >
                <span>{isGrammarChecking ? 'Scanning...' : 'Scan Now'}</span>
              </button>
            )}
          </div>

          {/* Active Diagnostic Scan Loading */}
          {isGrammarChecking && (
            <div className="p-8 rounded-2xl bg-white/[0.02] border border-white/[0.08] text-center space-y-3 animate-pulse">
              <Sparkles size={28} className="text-amber-400 mx-auto animate-pulse" />
              <h4 className="font-semibold text-xs text-amber-300">
                Inspecting Code Grammar & Variable Crimes...
              </h4>
              <p className="text-[11px] text-[#94a3b8] max-w-xs mx-auto">
                Scanning {activeFileName} for keyword misspellings, cursed identifier soup, and unhinged comments.
              </p>
            </div>
          )}

          {/* Grammar Result Cards */}
          {!isGrammarChecking && grammarResult && (
            <div className="space-y-3 animate-in fade-in duration-200">
              {/* 1. Skull Damage Meter */}
              <div className="p-3.5 rounded-2xl bg-ide-surface/80 border border-ide-border shadow-sm">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-amber-400 font-bold">
                    Damage Meter
                  </span>
                  <span className="text-xs font-mono font-semibold text-amber-400">
                    Level {grammarResult.skullDamageScore} / 5
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-white/[0.06] overflow-hidden mb-2">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      grammarResult.skullDamageScore === 1
                        ? 'w-[20%] bg-emerald-500'
                        : grammarResult.skullDamageScore === 2
                        ? 'w-[40%] bg-yellow-500'
                        : grammarResult.skullDamageScore === 3
                        ? 'w-[60%] bg-amber-500'
                        : grammarResult.skullDamageScore === 4
                        ? 'w-[80%] bg-orange-500'
                        : 'w-[100%] bg-red-600 animate-pulse'
                    }`}
                  />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-white">
                    {grammarResult.skullDamageTitle}
                  </span>
                  <span className="text-[10px] font-mono text-ide-muted">
                    Damage: {grammarResult.skullDamageScore} / 5
                  </span>
                </div>
              </div>

              {/* 2. Overall Roast */}
              <div className="p-3.5 rounded-2xl bg-ide-surface/60 border border-ide-border">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold text-ide-text uppercase tracking-wider mb-1.5">
                  <Sparkles size={11} className="text-amber-400" />
                  <span>The Roast</span>
                </div>
                <p className="text-xs text-[#cbd5e1] leading-relaxed italic">
                  "{grammarResult.overallRoast}"
                </p>
              </div>

              {/* 3. "What You Wrote vs. What You Meant" Table */}
              {grammarResult.items.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[10px] font-semibold text-[#64748b] uppercase tracking-wider px-1">
                    What You Wrote vs. What You Meant ({grammarResult.items.length})
                  </div>
                  <div className="space-y-2">
                    {grammarResult.items.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-2xl bg-white/[0.02] border border-white/[0.08] hover:border-white/[0.15] transition space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[9px] font-mono px-2 py-0.5 rounded bg-white/[0.06] text-amber-300">
                            {item.line ? `L${item.line}` : 'General'}
                          </span>
                          <span className="text-[9px] font-mono px-2 py-0.5 rounded bg-white/[0.06] text-ide-text border border-white/[0.08]">
                            {item.category.replace('_', ' ')}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs font-mono pt-1">
                          <div className="p-2 rounded-xl bg-red-950/20 border border-red-500/30 text-red-300 line-through truncate">
                            {item.whatYouWrote}
                          </div>
                          <div className="p-2 rounded-xl bg-emerald-950/20 border border-emerald-500/30 text-emerald-300 truncate font-semibold">
                            {item.whatYouMeant}
                          </div>
                        </div>
                        <div className="text-[11px] text-ide-muted leading-relaxed pt-1">
                          {item.roast}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 4. Smart Intent Translator */}
              {grammarResult.translatedIntent && (
                <div className="p-3.5 rounded-2xl bg-cyan-950/20 border border-cyan-500/30 space-y-1.5">
                  <div className="text-[10px] font-semibold text-cyan-300 uppercase tracking-wider">
                    Smart Intent Translator
                  </div>
                  <p className="text-[11px] text-cyan-100 leading-relaxed">
                    {grammarResult.translatedIntent}
                  </p>
                </div>
              )}

              {/* 5. 1-Click "Fix Code & Apply to Editor" Button */}
              {grammarResult.fixedCode && onApplyCodeToEditor && (
                <button
                  onClick={() => {
                    onApplyCodeToEditor(grammarResult.fixedCode, grammarResult.language || effectiveLanguage);
                    setAppliedCodeId('grammar-fixed');
                    setTimeout(() => setAppliedCodeId(null), 3000);
                  }}
                  className={`w-full flex items-center justify-center gap-2 py-2 rounded-xl font-medium text-xs transition shadow-sm ${
                    appliedCodeId === 'grammar-fixed'
                      ? 'bg-emerald-500/30 border border-emerald-400 text-emerald-200'
                      : 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border border-white/10 dark:border-zinc-200 hover:opacity-90 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2)] active:scale-95'
                  }`}
                >
                  <span>
                    {appliedCodeId === 'grammar-fixed'
                      ? 'Fixed & Applied to Editor! ✓'
                      : 'Fix Grammar & Apply to Editor'}
                  </span>
                </button>
              )}
            </div>
          )}

          {/* Empty State before first scan */}
          {!isGrammarChecking && !grammarResult && (
            <div className="p-6 rounded-2xl bg-white/[0.02] border border-white/[0.08] text-center space-y-3 my-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mx-auto text-amber-400">
                <Sparkles size={22} />
              </div>
              <h4 className="font-semibold text-xs text-white">
                Ready to Scan for Cursed Syntax
              </h4>
              <p className="text-[11px] text-[#94a3b8] leading-relaxed max-w-xs mx-auto">
                Catch cursed variable names like <code className="text-amber-300 font-mono">thingy2</code>, keyword typos like <code className="text-amber-300 font-mono">funtion</code>, unhinged comments, or language confusion in {effectiveLanguage.toUpperCase()}.
              </p>
              {onTriggerGrammarCheck && (
                <button
                  onClick={onTriggerGrammarCheck}
                  className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-medium text-xs transition shadow-sm active:scale-95"
                >
                  Start Grammar Diagnostic Scan
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};