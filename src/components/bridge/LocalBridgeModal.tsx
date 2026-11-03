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
} from 'lucide-react';
import { ProjectFile } from '../../types';

interface LocalBridgeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onFilesLoaded: (files: ProjectFile[], targetDir: string) => void;
  onBridgeStatusChange?: (connected: boolean) => void;
}

export const LocalBridgeModal: React.FC<LocalBridgeModalProps> = ({
  isOpen,
  onClose,
  onFilesLoaded,
  onBridgeStatusChange,
}) => {
  const [token, setToken] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [isDaemonConnected, setIsDaemonConnected] = useState<boolean>(false);
  const [mountedDir, setMountedDir] = useState<string>('');
  const [loadingToken, setLoadingToken] = useState<boolean>(true);
  const bridgeWsRef = useRef<WebSocket | null>(null);

  // Fetch or generate pairing token
  useEffect(() => {
    if (!isOpen) {
      if (bridgeWsRef.current) {
        bridgeWsRef.current.close();
        bridgeWsRef.current = null;
      }
      return;
    }

    setLoadingToken(true);
    fetch('/api/bridge/token')
      .then((res) => res.json())
      .then((data) => {
        if (data.token) {
          setToken(data.token);
          initBridgeSocket(data.token);
        }
      })
      .catch((err) => {
        console.error('Failed to get bridge token:', err);
        const fallback = Math.floor(100000 + Math.random() * 900000).toString();
        setToken(fallback);
        initBridgeSocket(fallback);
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
    return `node local-cpp-bridge.mjs --server ${serverWs} --token ${token} --dir ./`;
  };

  const handleCopyCommand = () => {
    navigator.clipboard.writeText(getBridgeCommand());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md select-none animate-in fade-in duration-200">
      <div className="relative w-full max-w-xl rounded-3xl bg-[#080d1a] border border-white/[0.12] p-6 shadow-2xl space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/[0.08]">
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
                Tunnel your PC's local files and C++ compiler directly into the Render cloud IDE.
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
            Save <code className="text-cyan-300 bg-white/[0.05] px-1 py-0.5 rounded">local-cpp-bridge.mjs</code> inside the local folder where your C++ project lives.
          </p>
          <a
            href="/api/bridge/download"
            download="local-cpp-bridge.mjs"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-200 text-xs font-semibold transition active:scale-98"
          >
            <Download size={14} />
            <span>Download local-cpp-bridge.mjs</span>
          </a>

          <div className="text-xs font-semibold text-white flex items-center gap-1.5 pt-2">
            <Terminal size={14} className="text-cyan-400" />
            <span>Step 2: Run Command in Your Local Terminal</span>
          </div>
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
            <AlertCircle size={13} className="text-amber-400" />
            <span>The bridge establishes an outbound WebSocket from your PC, bypassing NAT & firewalls.</span>
          </div>
        )}
      </div>
    </div>
  );
};