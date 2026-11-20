import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Radio,
  Copy,
  Check,
  Download,
  Terminal,
  FolderCheck,
  AlertCircle,
  ExternalLink,
  ShieldCheck,
  PowerOff,
  Zap,
} from 'lucide-react';
import { ProjectFile } from '../../types';
import { connectionManager } from '../../services/connectionManager';

interface LocalBridgeModalProps {
  isOpen: boolean;
  adminToken?: string;
  onClose: () => void;
  onFilesLoaded: (files: ProjectFile[], targetDir: string) => void;
  onBridgeStatusChange?: (connected: boolean) => void;
}

export const LocalBridgeModal: React.FC<LocalBridgeModalProps> = ({
  isOpen,
  adminToken,
  onClose,
  onFilesLoaded,
  onBridgeStatusChange,
}) => {
  const [token, setToken] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [isDaemonConnected, setIsDaemonConnected] = useState<boolean>(false);
  const [mountedDir, setMountedDir] = useState<string>('');
  const [loadingToken, setLoadingToken] = useState<boolean>(true);
  const [mode, setMode] = useState<'background' | 'interactive' | 'stop'>('background');
  const bridgeWsRef = useRef<WebSocket | null>(null);

  // Fetch or generate pairing token and probe local direct daemon
  useEffect(() => {
    if (!isOpen) {
      if (bridgeWsRef.current) {
        bridgeWsRef.current.close();
        bridgeWsRef.current = null;
      }
      return;
    }

    // Fast check if Localhost Daemon (Tier 1) is already running directly on local port
    const localPort = connectionManager.getState().localPort || 3005;
    fetch(`http://127.0.0.1:${localPort}/health`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.status === 'ok') {
          setIsDaemonConnected(true);
          if (data.targetDir) setMountedDir(data.targetDir);
          if (onBridgeStatusChange) onBridgeStatusChange(true);
          // Load files directly from local daemon
          fetch(`http://127.0.0.1:${localPort}/api/fs/list`)
            .then((r) => r.json())
            .then((fsData) => {
              if (fsData.success && fsData.files) {
                const projectFiles: ProjectFile[] = fsData.files.map((f: any) => ({
                  id: f.id || f.name,
                  name: f.name,
                  content: f.content,
                  isDirty: false,
                }));
                onFilesLoaded(projectFiles, fsData.targetDir || data.targetDir);
              }
            })
            .catch(() => {});
        }
      })
      .catch(() => {});

    setLoadingToken(true);
    fetch('/api/bridge/token', {
      headers: adminToken ? { 'x-admin-token': adminToken } : {},
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (data.token) {
          setToken(data.token);
          initBridgeSocket(data.token);
        }
      })
      .catch((err) => {
        console.warn('Remote bridge token unavailable (Render asleep or offline):', err.message);
        // Fallback token for offline / local direct mode
        setToken('LOCAL1');
      })
      .finally(() => setLoadingToken(false));

    return () => {
      if (bridgeWsRef.current) {
        bridgeWsRef.current.close();
        bridgeWsRef.current = null;
      }
    };
  }, [isOpen]);

  const initBridgeSocket = (pairToken: string) => {
    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/bridge?token=${pairToken}&type=browser`;
      const ws = new WebSocket(wsUrl);
      bridgeWsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.action === 'bridge:status') {
            setIsDaemonConnected(msg.connected);
            if (msg.dirName) setMountedDir(msg.dirName);
            if (onBridgeStatusChange) onBridgeStatusChange(msg.connected);

            // Automatically request file list if connected
            if (msg.connected) {
              ws.send(JSON.stringify({ id: 'initial_list', action: 'fs:list' }));
            }
          } else if (msg.action === 'fs:list:res' && msg.success && msg.files) {
            const projectFiles: ProjectFile[] = msg.files.map((f: any) => ({
              id: f.id || f.name,
              name: f.name,
              content: f.content,
              isDirty: false,
            }));
            onFilesLoaded(projectFiles, msg.targetDir || mountedDir);
          }
        } catch (err) {
          console.error('[Bridge Socket Parse Error]:', err);
        }
      };

      ws.onclose = () => {
        setIsDaemonConnected(false);
        if (onBridgeStatusChange) onBridgeStatusChange(false);
      };
    } catch (err) {
      console.warn('Failed to connect bridge WS:', err);
    }
  };

  const getBridgeCommand = () => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const serverWs = `${protocol}//${window.location.host}/ws/bridge`;

    if (mode === 'stop') {
      return `node local-cpp-bridge.mjs --stop`;
    }
    if (mode === 'background') {
      return `node local-cpp-bridge.mjs --server ${serverWs} --token ${token} --background`;
    }
    return `node local-cpp-bridge.mjs --server ${serverWs} --token ${token}`;
  };

  const handleCopyCommand = () => {
    navigator.clipboard.writeText(getBridgeCommand());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md select-none animate-in fade-in duration-200">
      <div className="relative w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-3xl bg-[#080d1a] border border-white/[0.12] p-6 shadow-2xl space-y-5 custom-scrollbar">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-300">
              <Radio size={18} />
            </div>
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                Pair Local Machine Bridge
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">
                  Reverse WebSocket
                </span>
              </h3>
              <p className="text-xs text-[#94a3b8]">
                Tunnel any folder & C++ compiler from your PC directly to this browser IDE.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white transition"
          >
            <X size={18} />
          </button>
        </div>

        {/* Multi-User & Cross-Platform Notice */}
        <div className="p-3 rounded-2xl bg-cyan-500/[0.06] border border-cyan-500/20 flex items-start gap-2.5 text-xs text-[#94a3b8]">
          <ShieldCheck size={16} className="text-cyan-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="text-cyan-200 font-semibold">100% Isolated & Works for Any User / Computer</div>
            <div>
              No folders or drive letters are hardcoded. Each browser session generates an ephemeral 6-digit pairing token. When User A pairs with their local folder, only User A's browser can access User A's files. Anyone else pairing will connect strictly to their own machine.
            </div>
          </div>
        </div>

        {/* Pairing Code Card */}
        <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/[0.08] flex items-center justify-between">
          <div>
            <div className="text-[11px] font-medium text-[#94a3b8] uppercase tracking-wider mb-1">
              Your 6-Digit Pairing Code
            </div>
            <div className="font-mono text-2xl font-bold tracking-widest text-cyan-300">
              {loadingToken ? '••••••' : token}
            </div>
          </div>

          {/* Connection Status Pill */}
          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-mono ${
              isDaemonConnected
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30 shadow-[0_0_15px_rgba(16,185,129,0.2)]'
                : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isDaemonConnected ? 'bg-emerald-400' : 'bg-amber-400 animate-ping'
              }`}
            />
            <span>{isDaemonConnected ? 'Paired & Active' : 'Waiting for Local PC...'}</span>
          </div>
        </div>

        {/* Instructions */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Terminal size={14} className="text-cyan-400" />
            <span>Step 1: Download the Bridge Script</span>
          </div>
          <p className="text-xs text-[#94a3b8]">
            Save <code className="text-cyan-300 bg-white/[0.05] px-1 py-0.5 rounded">local-cpp-bridge.mjs</code> inside any folder you want to work on.
          </p>
          <a
            href={adminToken ? `/api/bridge/download?adminToken=${encodeURIComponent(adminToken)}` : '/api/bridge/download'}
            download="local-cpp-bridge.mjs"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-200 text-xs font-semibold transition active:scale-98"
          >
            <Download size={14} />
            <span>Download local-cpp-bridge.mjs</span>
          </a>

          <div className="text-xs font-semibold text-white flex items-center justify-between pt-2">
            <div className="flex items-center gap-1.5">
              <Terminal size={14} className="text-cyan-400" />
              <span>Step 2: Choose Bridge Mode & Run in Terminal</span>
            </div>
          </div>

          {/* Mode Selector Tabs */}
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#03060c] border border-white/[0.08]">
            <button
              onClick={() => setMode('background')}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition ${
                mode === 'background'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                  : 'text-[#94a3b8] hover:text-white'
              }`}
            >
              <Zap size={13} />
              <span>Silent Background</span>
            </button>
            <button
              onClick={() => setMode('interactive')}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition ${
                mode === 'interactive'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                  : 'text-[#94a3b8] hover:text-white'
              }`}
            >
              <Terminal size={13} />
              <span>Foreground Console</span>
            </button>
            <button
              onClick={() => setMode('stop')}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition ${
                mode === 'stop'
                  ? 'bg-red-500/20 text-red-300 border border-red-500/40 shadow-sm'
                  : 'text-[#94a3b8] hover:text-white'
              }`}
            >
              <PowerOff size={13} />
              <span>Stop Daemon</span>
            </button>
          </div>

          {/* Mode description */}
          <p className="text-[11px] text-[#94a3b8]">
            {mode === 'background' && (
              <span>
                🚀 <strong className="text-cyan-300">Silent Daemon:</strong> Spawns in the background with detached process. <em>You can safely close the terminal immediately!</em>
              </span>
            )}
            {mode === 'interactive' && (
              <span>
                💻 <strong className="text-cyan-300">Foreground:</strong> Streams live compiler logs directly inside your terminal window while you work.
              </span>
            )}
            {mode === 'stop' && (
              <span>
                🛑 <strong className="text-red-300">Stop Bridge:</strong> Shuts down any active background daemon process and cleans up PID locks.
              </span>
            )}
          </p>

          <div className="relative group">
            <pre className="p-3 rounded-xl bg-[#03060c] border border-white/[0.1] font-mono text-xs text-[#cbd5e1] overflow-x-auto whitespace-pre-wrap select-all">
              {getBridgeCommand()}
            </pre>
            <button
              onClick={handleCopyCommand}
              className="absolute top-2.5 right-2.5 p-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-[#94a3b8] hover:text-white transition flex items-center gap-1 text-[11px] font-mono"
            >
              {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.06] text-[11px] text-[#94a3b8] space-y-1">
            <div className="font-semibold text-white/90">💡 Terminal Tip for Windows PowerShell:</div>
            <div>
              If navigating to a folder with spaces in PowerShell, enclose the path in quotes:
              <br />
              <code className="text-cyan-300 font-mono">cd "D:\C++ compiler with ai agent"</code>
            </div>
          </div>
        </div>

        {/* Status notice */}
        {isDaemonConnected ? (
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FolderCheck size={16} />
              <span>Mounted Local Directory: <strong className="font-mono">{mountedDir}</strong></span>
            </div>
            <button
              onClick={onClose}
              className="px-3 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-white font-medium text-xs transition"
            >
              Enter IDE
            </button>
          </div>
        ) : (
          <div className="text-[11px] text-[#64748b] flex items-center gap-1.5">
            <AlertCircle size={13} className="text-amber-400 shrink-0" />
            <span>Outbound reverse WebSocket connection: no port forwarding, public IP, or firewall changes required.</span>
          </div>
        )}
      </div>
    </div>
  );
};
