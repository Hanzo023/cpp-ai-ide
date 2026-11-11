import React, { useState, useEffect } from 'react';
import { Wifi, WifiOff, RefreshCw, Radio, CheckCircle, ShieldAlert } from 'lucide-react';
import { networkManager, NetworkStatus, NetworkMode } from '../services/networkManager';

export const NetworkStatusBadge: React.FC = () => {
  const [status, setStatus] = useState<NetworkStatus>(networkManager.getStatus());
  const [isOpen, setIsOpen] = useState(false);
  const [isChecking, setIsChecking] = useState(false);

  useEffect(() => {
    const unsubscribe = networkManager.subscribe((newStatus) => {
      setStatus(newStatus);
    });
    return () => unsubscribe();
  }, []);

  const handleModeChange = (mode: NetworkMode) => {
    networkManager.setPreference(mode);
  };

  const handleRefresh = async () => {
    setIsChecking(true);
    await networkManager.checkConnection();
    setIsChecking(false);
  };

  const isOnline = status.isOnline;

  return (
    <div className="relative">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-full text-xs font-medium transition-all duration-200 border shrink-0 ${
          isOnline
            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'
            : 'bg-amber-500/10 text-amber-400 border-amber-500/30 hover:bg-amber-500/20'
        }`}
        title={`Network Mode: ${isOnline ? 'Online' : 'Offline'} (${status.preference})`}
        aria-label="Network Status"
      >
        <span className="relative flex h-2 w-2 shrink-0">
          {isOnline && (
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          )}
          <span
            className={`relative inline-flex rounded-full h-2 w-2 ${
              isOnline ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
          ></span>
        </span>

        {isOnline ? (
          <>
            <Wifi className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Online</span>
            {status.latencyMs !== null && (
              <span className="text-[10px] opacity-75 font-mono hidden md:inline">{status.latencyMs}ms</span>
            )}
          </>
        ) : (
          <>
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Offline</span>
          </>
        )}
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-24px)] rounded-xl bg-slate-900 border border-slate-700/70 shadow-2xl p-3 z-50 text-slate-200 text-xs animate-in fade-in zoom-in-95">
          <div className="flex items-center justify-between pb-2 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-sky-400" />
              <span className="font-semibold text-sm">Network Environment</span>
            </div>
            <button
              onClick={handleRefresh}
              className={`p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 ${
                isChecking ? 'animate-spin' : ''
              }`}
              title="Ping connection"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="my-2.5 p-2 rounded-lg bg-slate-800/60 border border-slate-700/50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              {isOnline ? (
                <CheckCircle className="w-4 h-4 text-emerald-400" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-400" />
              )}
              <div>
                <div className="font-medium">
                  {isOnline ? '🟢 Connected (Online Mode)' : '⚡ Offline Mode Active'}
                </div>
                <div className="text-[10px] text-slate-400">
                  {isOnline
                    ? 'Cloud AI & Compiler Server active'
                    : 'Client VM & In-App AI Doctor active'}
                </div>
              </div>
            </div>
            {status.latencyMs !== null && (
              <span className="text-[10px] font-mono text-emerald-400 font-semibold">
                {status.latencyMs}ms
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold text-slate-400">Mode Preference:</span>
            {(['auto', 'force-online', 'force-offline'] as NetworkMode[]).map((mode) => (
              <button
                key={mode}
                onClick={() => handleModeChange(mode)}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-left transition-colors ${
                  status.preference === mode
                    ? 'bg-sky-500/20 text-sky-300 font-medium border border-sky-500/40'
                    : 'hover:bg-slate-800/80 text-slate-300 border border-transparent'
                }`}
              >
                <span className="capitalize">
                  {mode === 'auto'
                    ? 'Auto-Detect (Recommended)'
                    : mode === 'force-online'
                    ? 'Force Online Mode'
                    : 'Force Offline Mode'}
                </span>
                {status.preference === mode && <span className="text-sky-400 font-bold">✓</span>}
              </button>
            ))}
          </div>

          <div className="mt-3 pt-2 border-t border-slate-800/80 text-[10px] text-slate-400 flex items-center justify-between">
            <span>Stand-alone Android APK</span>
            <button
              onClick={() => setIsOpen(false)}
              className="text-sky-400 hover:text-sky-300 font-medium"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
