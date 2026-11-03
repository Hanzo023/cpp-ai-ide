import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Sparkles,
  MessageSquare,
  Settings as SettingsIcon,
  Check,
  AlertTriangle,
  Send,
  Wand2,
  Eye,
  ShieldAlert,
  Zap,
  Mic,
  MicOff,
  ScreenShare,
  Image as ImageIcon,
  Paperclip,
  X,
  Bot,
  Radio,
  Volume2,
  Terminal,
  Layers,
  ArrowRight,
} from 'lucide-react';
import {
  AIBugReport,
  AgentSettings,
  ChatMessage,
  ChatAttachment,
  RemoteControlAction,
} from '../../types';

interface AIAgentPanelProps {
  bugReports: AIBugReport[];
  isAnalyzing: boolean;
  settings: AgentSettings;
  onOpenSettings: () => void;
  onApplyFix: (report: AIBugReport) => void;
  onSelectBugReport: (report: AIBugReport | null) => void;
  selectedBugReportId: string | null;
  onSendMessage: (content: string, attachments?: ChatAttachment[]) => void;
  chatMessages: ChatMessage[];
  isChatLoading: boolean;
  activeCode: string;
  activeFileName: string;
  isRemoteControlGranted: boolean;
  onRequestRemoteControl: () => void;
  onRevokeRemoteControl: () => void;
  isLiveVoiceActive: boolean;
  onToggleLiveVoice: () => void;
}

export const AIAgentPanel: React.FC<AIAgentPanelProps> = ({
  bugReports,
  isAnalyzing,
  settings,
  onOpenSettings,
  onApplyFix,
  onSelectBugReport,
  selectedBugReportId,
  onSendMessage,
  chatMessages,
  isChatLoading,
  activeCode,
  activeFileName,
  isRemoteControlGranted,
  onRequestRemoteControl,
  onRevokeRemoteControl,
  isLiveVoiceActive,
  onToggleLiveVoice,
}) => {
  const [activeTab, setActiveTab] = useState<'spotter' | 'chat'>('spotter');
  const [inputMessage, setInputMessage] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [interimSpeech, setInterimSpeech] = useState('');
  const [isScreenCapturing, setIsScreenCapturing] = useState(false);
  const [audioWaveform, setAudioWaveform] = useState<number[]>([15, 25, 40, 60, 35, 20, 45, 80, 50, 30, 60, 40]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const waveformAnimRef = useRef<number | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll chat to bottom
  useEffect(() => {
    if (activeTab === 'chat') {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages, activeTab]);

  // Web Audio Visualizer for Gemini Live Voice Session
  useEffect(() => {
    if (isLiveVoiceActive) {
      let isSubscribed = true;
      navigator.mediaDevices
        ?.getUserMedia({ audio: true })
        .then((stream) => {
          if (!isSubscribed) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          micStreamRef.current = stream;
          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
          const audioCtx = new AudioContextClass();
          audioContextRef.current = audioCtx;
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          analyserRef.current = analyser;

          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          const updateWaveform = () => {
            if (!analyserRef.current) return;
            analyserRef.current.getByteFrequencyData(dataArray);
            const slices = [];
            for (let i = 0; i < 12; i++) {
              const val = dataArray[i * 2] || 10;
              slices.push(Math.max(10, Math.round((val / 255) * 100)));
            }
            setAudioWaveform(slices);
            waveformAnimRef.current = requestAnimationFrame(updateWaveform);
          };
          waveformAnimRef.current = requestAnimationFrame(updateWaveform);
        })
        .catch(() => {
          // Fallback animated waveform if mic permission denied
          const interval = setInterval(() => {
            setAudioWaveform(Array.from({ length: 12 }, () => Math.floor(Math.random() * 70) + 15));
          }, 120);
          return () => clearInterval(interval);
        });

      return () => {
        isSubscribed = false;
        if (waveformAnimRef.current) cancelAnimationFrame(waveformAnimRef.current);
        if (micStreamRef.current) micStreamRef.current.getTracks().forEach((t) => t.stop());
        if (audioContextRef.current) audioContextRef.current.close().catch(() => {});
      };
    }
  }, [isLiveVoiceActive]);

  // Voice-to-Text STT (SpeechRecognition)
  const toggleSpeechRecognition = () => {
    if (isRecording) {
      recognitionRef.current?.stop();
      setIsRecording(false);
      setInterimSpeech('');
      return;
    }

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      alert('Speech Recognition is not supported in this browser. Please type your message.');
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-US';

      recognition.onstart = () => {
        setIsRecording(true);
      };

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
          setInputMessage((prev) => (prev ? `${prev} ${final}` : final));
          setInterimSpeech('');
        } else {
          setInterimSpeech(interim);
        }
      };

      recognition.onerror = () => {
        setIsRecording(false);
        setInterimSpeech('');
      };

      recognition.onend = () => {
        setIsRecording(false);
        setInterimSpeech('');
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      console.warn('SpeechRecognition failed to start:', err);
    }
  };

  // Screen Capture (getDisplayMedia)
  const handleCaptureScreen = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      alert('Screen capture API is not available on this browser.');
      return;
    }

    try {
      setIsScreenCapturing(true);
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'always' } as any,
      });

      const video = document.createElement('video');
      video.srcObject = stream;
      await video.play();

      // Create snapshot canvas
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/png');
        setAttachments((prev) => [
          ...prev,
          {
            name: `screen_capture_${Date.now()}.png`,
            type: 'image/png',
            dataUrl,
          },
        ]);
        setActiveTab('chat');
      }

      // Stop stream tracks
      stream.getTracks().forEach((t) => t.stop());
    } catch (err) {
      // User cancelled screen capture dialog
    } finally {
      setIsScreenCapturing(false);
    }
  };

  // Handle Photo & File Uploads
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
                  name: `clipboard_paste_${Date.now()}.png`,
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

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if ((!inputMessage.trim() && attachments.length === 0) || isChatLoading) return;
    onSendMessage(inputMessage.trim(), attachments);
    setInputMessage('');
    setAttachments([]);
    setInterimSpeech('');
    if (isRecording) {
      recognitionRef.current?.stop();
      setIsRecording(false);
    }
  };

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const quickPrompts = [
    {
      label: '🌲 Explain AST',
      text: 'Walk through the Abstract Syntax Tree (AST) structure of this C++ code and explain how each declaration is resolved.',
    },
    {
      label: '⚠️ Find Memory Leaks',
      text: 'Audit this code for dynamic memory leaks, dangling pointers, and missing delete/delete[] statements.',
    },
    {
      label: '⚡ Optimize Big-O',
      text: 'Analyze the asymptotic time and space complexity of this program. How can we optimize it?',
    },
    {
      label: '🔬 Dry-Run Step-by-Step',
      text: 'Perform a step-by-step dry-run of this code trace, showing variable values and stack frames at each line.',
    },
  ];

  return (
    <div
      onPaste={handlePaste}
      className="flex flex-col h-full bg-[#060911]/90 border-l border-white/[0.08] select-none text-xs font-sans relative"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.08] bg-[#0c121e]/80 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-300">
            <Sparkles size={13} className="animate-pulse-purple" />
          </div>
          <span className="font-bold text-xs tracking-tight text-white">
            Code Doctor
          </span>
          {settings.watchMode && (
            <span className="flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500/15 text-emerald-400 font-mono border border-emerald-500/25">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live
            </span>
          )}
        </div>

        {/* Tab & Mode Switchers */}
        <div className="flex items-center gap-1">
          {/* Live Voice Session Button */}
          <button
            onClick={onToggleLiveVoice}
            title={isLiveVoiceActive ? 'Disconnect Live Voice Session' : 'Start Gemini Live Voice Session'}
            className={`px-2 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1 ${
              isLiveVoiceActive
                ? 'bg-gradient-to-r from-cyan-500/30 to-purple-500/30 text-cyan-300 border border-cyan-400/50 shadow-[0_0_12px_rgba(6,182,212,0.3)]'
                : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.05]'
            }`}
          >
            <Radio size={12} className={isLiveVoiceActive ? 'animate-pulse text-cyan-400' : ''} />
            <span>Live</span>
          </button>

          <button
            onClick={() => setActiveTab('spotter')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1 ${
              activeTab === 'spotter'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.05]'
            }`}
          >
            <Zap size={12} />
            Spotter
            {bugReports.length > 0 && (
              <span className="ml-1 px-1.5 py-0.2 rounded-full text-[9px] bg-red-500 text-white font-mono font-bold">
                {bugReports.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('chat')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1 ${
              activeTab === 'chat'
                ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.05]'
            }`}
          >
            <MessageSquare size={12} />
            Copilot
          </button>

          <button
            onClick={onOpenSettings}
            title="Configure AI API & Encrypted Vault"
            className="p-1 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white transition ml-1"
          >
            <SettingsIcon size={14} />
          </button>
        </div>
      </div>

      {/* Gemini Live Voice Active Waveform Banner */}
      {isLiveVoiceActive && (
        <div className="px-4 py-2.5 bg-gradient-to-r from-cyan-950/60 to-purple-950/60 border-b border-cyan-500/30 flex items-center justify-between backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <div className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
            <div className="flex flex-col">
              <span className="text-[11px] font-bold text-white tracking-wide flex items-center gap-1">
                Gemini Live Voice Active
                <span className="text-[9px] font-mono text-cyan-300 uppercase px-1 rounded bg-cyan-500/20">
                  16kHz PCM
                </span>
              </span>
              <span className="text-[10px] text-[#94a3b8] truncate max-w-[200px]">
                Context: {activeFileName}
              </span>
            </div>
          </div>

          {/* Animated Liquid Waveform Visualizer */}
          <div className="flex items-center gap-0.5 h-6 px-2 py-1 rounded-lg bg-black/40 border border-white/10">
            {audioWaveform.map((height, i) => (
              <div
                key={i}
                className="w-1 rounded-full bg-gradient-to-t from-cyan-400 to-purple-400 transition-all duration-75"
                style={{ height: `${height}%` }}
              />
            ))}
          </div>
        </div>
      )}

      {/* Remote Control Consent Banner */}
      {settings.remoteControlEnabled && !isRemoteControlGranted && (
        <div className="p-3 bg-purple-950/40 border-b border-purple-500/30 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] text-purple-200">
            <Bot size={15} className="text-purple-400 flex-shrink-0" />
            <span>Agent Remote Takeover is enabled in settings. Grant access?</span>
          </div>
          <button
            onClick={onRequestRemoteControl}
            className="px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-semibold text-[10px] transition flex-shrink-0 shadow"
          >
            Grant Access
          </button>
        </div>
      )}

      {/* TAB 1: Code Doctor Spotter Cards */}
      {activeTab === 'spotter' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {isAnalyzing && (
            <div className="flex items-center justify-center gap-2 py-3 text-cyan-400 text-xs animate-pulse">
              <Zap size={14} className="animate-spin" />
              <span>Analyzing AST and dynamic heap pointers...</span>
            </div>
          )}

          {bugReports.length === 0 && !isAnalyzing ? (
            <div className="flex flex-col items-center justify-center h-52 text-center p-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 mb-3">
                <Check size={22} />
              </div>
              <h3 className="font-semibold text-xs text-white">Clean Introspective Pass</h3>
              <p className="text-[11px] text-[#94a3b8] mt-1 max-w-xs">
                No memory leaks, dangling pointers, or out-of-bounds accesses detected in active file.
              </p>
            </div>
          ) : (
            bugReports.map((report) => {
              const isSelected = selectedBugReportId === report.id;
              const isCritical = report.severity === 'critical';

              return (
                <div
                  key={report.id}
                  onClick={() => onSelectBugReport(isSelected ? null : report)}
                  className={`p-3.5 rounded-2xl border transition-all duration-200 cursor-pointer ${
                    isSelected
                      ? 'bg-purple-950/30 border-purple-500/60 shadow-lg shadow-purple-950/40'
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

                  <p className="text-[11px] text-[#94a3b8] leading-relaxed mb-2.5">
                    {report.explanation}
                  </p>

                  {/* Suggestion & 1-Click Apply Fix */}
                  <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
                    <span className="text-[10px] text-cyan-300 font-mono truncate">
                      {report.suggestion}
                    </span>

                    {report.replacementCode && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onApplyFix(report);
                        }}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-medium text-[11px] transition shadow-md shadow-purple-900/30 flex-shrink-0 cursor-pointer active:scale-95"
                      >
                        <Wand2 size={12} />
                        <span>Apply Fix</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: AI Copilot Chat with Voice & Multimodal Input */}
      {activeTab === 'chat' && (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Quick Prompts */}
          <div className="p-2 border-b border-white/[0.06] bg-black/20 flex gap-1.5 overflow-x-auto scrollbar-none">
            {quickPrompts.map((p) => (
              <button
                key={p.label}
                onClick={() => onSendMessage(p.text)}
                className="px-2.5 py-1 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-[10px] text-[#94a3b8] hover:text-white whitespace-nowrap transition border border-white/[0.06]"
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Messages Stream */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {chatMessages.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 text-center p-4">
                <div className="w-10 h-10 rounded-2xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400 mb-2">
                  <Bot size={20} />
                </div>
                <h4 className="text-xs font-semibold text-white">C++ AI Copilot Ready</h4>
                <p className="text-[11px] text-[#94a3b8] mt-1 max-w-xs">
                  Ask questions, speak via microphone, upload diagrams or screen-share to inspect compiler anomalies.
                </p>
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
                      className={`max-w-[88%] p-3 rounded-2xl text-xs leading-relaxed ${
                        isUser
                          ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md'
                          : 'bg-white/[0.04] border border-white/[0.08] text-[#e2e8f0]'
                      }`}
                    >
                      {/* Image attachments thumbnail preview */}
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
                                <div className="p-2 bg-black/40 text-[10px] font-mono text-cyan-300">
                                  📄 {att.name}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Tool Action Badge */}
                      {msg.toolCall && (
                        <div className="mb-2 p-2 rounded-xl bg-purple-950/60 border border-purple-400/40 text-[11px] font-mono text-purple-200 flex items-center gap-1.5">
                          <Bot size={13} className="text-cyan-400" />
                          <span>
                            Executed: {msg.toolCall.name} (
                            {JSON.stringify(msg.toolCall.args).slice(0, 45)}...)
                          </span>
                        </div>
                      )}

                      <div className="whitespace-pre-wrap select-text font-sans">
                        {msg.content}
                      </div>
                    </div>
                    <span className="text-[9px] text-[#64748b] mt-1 px-1">
                      {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                );
              })
            )}

            {isChatLoading && (
              <div className="flex items-center gap-2 text-purple-400 text-xs py-2 px-1">
                <Sparkles size={14} className="animate-spin" />
                <span>Thinking and analyzing code context...</span>
              </div>
            )}
            <div ref={chatBottomRef} />
          </div>

          {/* Staged Attachments Preview Bar */}
          {attachments.length > 0 && (
            <div className="px-3 py-2 bg-black/40 border-t border-white/[0.08] flex items-center gap-2 overflow-x-auto">
              {attachments.map((att, i) => (
                <div
                  key={i}
                  className="relative group rounded-xl border border-cyan-500/40 overflow-hidden flex-shrink-0 bg-white/[0.05]"
                >
                  {att.type.startsWith('image/') ? (
                    <img src={att.dataUrl} alt={att.name} className="w-12 h-12 object-cover" />
                  ) : (
                    <div className="w-12 h-12 flex items-center justify-center font-mono text-[9px] text-cyan-300 p-1 text-center">
                      {att.name.slice(-4)}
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

          {/* Interim Speech Preview */}
          {interimSpeech && (
            <div className="px-3 py-1.5 bg-cyan-950/40 border-t border-cyan-500/30 text-[11px] text-cyan-200 italic flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
              <span>Transcribing: "{interimSpeech}"</span>
            </div>
          )}

          {/* Input & Action Bar */}
          <form
            onSubmit={handleSendChat}
            className="p-2.5 border-t border-white/[0.08] bg-[#0c121e]/80 flex flex-col gap-2"
          >
            <div className="flex items-center gap-1.5">
              {/* Hidden file input */}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.cpp,.h,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />

              {/* Upload image / file button */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Attach Photo or C++ File"
                className="p-2 rounded-xl text-[#94a3b8] hover:text-white hover:bg-white/[0.08] transition"
              >
                <Paperclip size={15} />
              </button>

              {/* Screen capture button */}
              <button
                type="button"
                onClick={handleCaptureScreen}
                disabled={isScreenCapturing}
                title="Share Screen / Capture Bug"
                className={`p-2 rounded-xl transition ${
                  isScreenCapturing
                    ? 'text-cyan-400 bg-cyan-500/20'
                    : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.08]'
                }`}
              >
                <ScreenShare size={15} />
              </button>

              {/* Voice-to-Text Mic Dictation Button */}
              <button
                type="button"
                onClick={toggleSpeechRecognition}
                title={isRecording ? 'Stop Recording' : 'Speak to Transcribe'}
                className={`p-2 rounded-xl transition ${
                  isRecording
                    ? 'text-red-400 bg-red-500/20 animate-pulse border border-red-500/40'
                    : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.08]'
                }`}
              >
                {isRecording ? <MicOff size={15} /> : <Mic size={15} />}
              </button>

              {/* Text Input Area */}
              <input
                type="text"
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                placeholder={
                  isRecording
                    ? 'Listening...'
                    : 'Ask Code Doctor or paste screenshot (Ctrl+V)...'
                }
                className="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/[0.1] text-xs text-white placeholder-[#64748b] focus:outline-none focus:border-purple-400/60"
              />

              {/* Send Button */}
              <button
                type="submit"
                disabled={(!inputMessage.trim() && attachments.length === 0) || isChatLoading}
                className="p-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white disabled:opacity-40 disabled:cursor-not-allowed transition shadow-md"
              >
                <Send size={14} />
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
