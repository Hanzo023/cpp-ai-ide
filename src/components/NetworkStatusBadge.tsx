import React, { useState, useEffect } from 'react';
import {
  Wifi,
  WifiOff,
  RefreshCw,
  Radio,
  CheckCircle,
  ShieldAlert,
  Cloud,
  Laptop,
  AlertTriangle,
  Zap,
  Server,
  ChevronDown,
} from 'lucide-react';
import { connectionManager, ConnectionState, BackendTier, ConnectionMode } from '../services/connectionManager';

export const NetworkStatusBadge: React.FC = () => {
  const [state, setState] = useState<ConnectionState>(connectionManager.getState());
  const [isOpen, setIsOpen] = useState(false);
  const [isProbing, setIsProbing] = useState(false);

  useEffect(() => {
    const unsubscribe = connectionManager.subscribe((newState) => {
      setState(newState);
    });
    return () => unsubscribe();
  }, []);

  const handleModeChange = (mode: ConnectionMode) => {
    if (mode === 'force-local') {
      connectionManager.setCloudDisabled(true);
    }
    connectionManager.setMode(mode);
  };

  const handleToggleCloud = () => {
    connectionManager.setCloudDisabled(!state.disableCloud);
  };

  const handleRefresh = async () => {
    setIsProbing(true);
    await connectionManager.probeAllTiers();
    setIsProbing(false);
  };

  const activeTier = state.activeTier;
  const isLocalOnline = state.tier1Local.status === 'online';
  const isCloudOnline = state.tier2Cloud.status === 'online';

  // Badge appearance based on active tier
  let badgeConfig = {
    label: 'Fallback API Mode',
    shortLabel: 'Fallback',
    icon: <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />,
    style: 'bg-amber-500/15 text-amber-300 border-amber-500/40 hover:bg-amber-500/25',
    pingClass: 'bg-amber-400',
    dotClass: 'bg-amber-400',
    latency: null as number | null,
    tierPrefix: '⚠️',
  };

  if (activeTier === 'local') {
    badgeConfig = {
      label: 'Local Daemon',
      shortLabel: 'Localhost',
      icon: <Laptop className="w-3.5 h-3.5 text-emerald-400 shrink-0" />,
      style: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/25 shadow-[0_0_12px_rgba(16,185,129,0.2)]',
      pingClass: 'bg-emerald-400',
      dotClass: 'bg-emerald-400',
      latency: state.tier1Local.latencyMs,
      tierPrefix: '🟢',
    };
  } else if (activeTier === 'cloud') {
    badgeConfig = {
      label: 'Render Cloud',
      shortLabel: 'Render',
      icon: <Cloud className="w-3.5 h-3.5 text-sky-400 shrink-0" />,
      style: 'bg-sky-500/15 text-sky-300 border-sky-500/40 hover:bg-sky-500/25 shadow-[0_0_12px_rgba(14,165,233,0.2)]',
      pingClass: 'bg-sky-400',
      dotClass: 'bg-sky-400',
      latency: state.tier2Cloud.latencyMs,
      tierPrefix: '☁️',
    };
  }

  return (
    <div className="relative">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-full text-xs font-medium transition-all duration-200 border shrink-0 min-h-[32px] ${badgeConfig.style}`}
        title={`Backend Tier: ${badgeConfig.label} (${state.mode})`}
        aria-label="Backend Connection Status"
      >
        <span className="relative flex h-2 w-2 shrink-0">
          <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${badgeConfig.pingClass} opacity-75`}></span>
          <span className={`relative inline-flex rounded-full h-2 w-2 ${badgeConfig.dotClass}`}></span>
        </span>

        {badgeConfig.icon}
        <span className="font-semibold tracking-tight hidden xs:inline">{badgeConfig.tierPrefix}</span>
        <span className="hidden md:inline font-mono font-medium">{badgeConfig.label}</span>
        <span className="hidden sm:inline md:hidden font-mono font-medium">{badgeConfig.shortLabel}</span>

        {badgeConfig.latency !== null && (
          <span className="text-[10px] opacity-80 font-mono hidden lg:inline ml-0.5">
            {badgeConfig.latency}ms
          </span>
        )}
        <ChevronDown className="w-3 h-3 opacity-60 ml-0.5 hidden sm:inline" />
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-16px)] rounded-xl bg-slate-900 border border-slate-700/80 shadow-2xl p-3.5 z-50 text-slate-200 text-xs animate-in fade-in zoom-in-95 backdrop-blur-xl">
          {/* Header */}
          <div className="flex items-center justify-between pb-2 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-sky-400" />
              <span className="font-semibold text-sm">Backend Failover Router</span>
            </div>
            <button
              onClick={handleRefresh}
              disabled={isProbing}
              className={`p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-100 transition-colors ${
                isProbing ? 'animate-spin text-sky-400' : ''
              }`}
              title="Probe all backend tiers"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Active Tier Summary Card */}
          <div className="my-2.5 p-2.5 rounded-lg bg-slate-800/70 border border-slate-700/60 flex items-start gap-2.5">
            {activeTier === 'local' ? (
              <Laptop className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            ) : activeTier === 'cloud' ? (
              <Cloud className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-slate-100 flex items-center justify-between">
                <span>Active: {badgeConfig.tierPrefix} {badgeConfig.label}</span>
                {badgeConfig.latency !== null && (
                  <span className="text-[10px] font-mono text-emerald-400 font-bold">
                    {badgeConfig.latency}ms
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                {activeTier === 'local' && 'Direct native g++ compilation on 127.0.0.1 (Zero cloud latency)'}
                {activeTier === 'cloud' && 'Render cloud compiler & WebSocket watch server active'}
                {activeTier === 'fallback' && (
                  <span className="text-amber-300">
                    {state.lastFailoverReason || 'Cloud asleep / free-tier limit reached. Public Wandbox API active.'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 3-Tier Status Matrix */}
          <div className="space-y-1.5 my-2.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Connection Matrix
            </span>

            {/* Tier 1: Local Daemon */}
            <div className={`p-2 rounded-md border flex items-center justify-between ${
              activeTier === 'local' ? 'bg-emerald-950/30 border-emerald-500/40' : 'bg-slate-800/40 border-slate-800'
            }`}>
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${isLocalOnline ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                <div>
                  <div className="font-medium text-[11px] text-slate-200">
                    Tier 1: Local Daemon (127.0.0.1:{state.localPort})
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {isLocalOnline
                      ? `Online (${state.tier1Local.latencyMs}ms) • Native g++`
                      : 'Offline (Run start-bridge.bat)'}
                  </div>
                </div>
              </div>
              {state.mode !== 'force-local' && (
                <button
                  onClick={() => handleModeChange('force-local')}
                  className="px-2 py-0.5 text-[10px] bg-slate-700 hover:bg-slate-600 rounded text-slate-200"
                >
                  Use
                </button>
              )}
            </div>

            {/* Tier 2: Render Cloud */}
            <div className={`p-2 rounded-md border flex items-center justify-between ${
              activeTier === 'cloud' ? 'bg-sky-950/30 border-sky-500/40' : 'bg-slate-800/40 border-slate-800'
            }`}>
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${state.disableCloud ? 'bg-slate-500' : isCloudOnline ? 'bg-sky-400' : 'bg-amber-500'}`} />
                <div>
                  <div className="font-medium text-[11px] text-slate-200">
                    Tier 2: Render Cloud Server {state.disableCloud && <span className="text-[10px] text-emerald-400 font-mono">(Muted)</span>}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {state.disableCloud
                      ? 'Disabled (Localhost Only Mode active)'
                      : isCloudOnline
                      ? `Online (${state.tier2Cloud.latencyMs}ms)`
                      : (state.tier2Cloud.error || 'Sleeping / Limit Exceeded')}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={handleToggleCloud}
                  className={`px-2 py-0.5 text-[10px] rounded transition-colors ${
                    state.disableCloud
                      ? 'bg-emerald-900/50 hover:bg-emerald-800/60 text-emerald-300 border border-emerald-500/40'
                      : 'bg-slate-700 hover:bg-slate-600 text-slate-300'
                  }`}
                  title={state.disableCloud ? 'Unmute Render Cloud connection' : 'Stop all Render Cloud connection attempts'}
                >
                  {state.disableCloud ? 'Unmute' : 'Mute'}
                </button>
                {!state.disableCloud && state.mode !== 'force-cloud' && (
                  <button
                    onClick={() => handleModeChange('force-cloud')}
                    className="px-2 py-0.5 text-[10px] bg-slate-700 hover:bg-slate-600 rounded text-slate-200"
                  >
                    Use
                  </button>
                )}
              </div>
            </div>

            {/* Tier 3: Serverless Fallback */}
            <div className={`p-2 rounded-md border flex items-center justify-between ${
              activeTier === 'fallback' ? 'bg-amber-950/30 border-amber-500/40' : 'bg-slate-800/40 border-slate-800'
            }`}>
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                <div>
                  <div className="font-medium text-[11px] text-slate-200">
                    Tier 3: Serverless Emergency Fallback
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Wandbox & Piston Public API + Direct AI
                  </div>
                </div>
              </div>
              {state.mode !== 'force-fallback' && (
                <button
                  onClick={() => handleModeChange('force-fallback')}
                  className="px-2 py-0.5 text-[10px] bg-slate-700 hover:bg-slate-600 rounded text-slate-200"
                >
                  Use
                </button>
              )}
            </div>
          </div>

          {/* Mode Switcher */}
          <div className="space-y-1 mt-3 pt-2.5 border-t border-slate-800">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Failover Mode
            </span>
            {[
              { id: 'auto', label: 'Auto Failover (Tier 1 → Tier 2 → Tier 3)' },
              { id: 'force-local', label: 'Force Localhost (Tier 1)' },
              { id: 'force-cloud', label: 'Force Render Cloud (Tier 2)' },
              { id: 'force-fallback', label: 'Force Emergency Mode (Tier 3)' },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => handleModeChange(item.id as ConnectionMode)}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-left transition-colors text-[11px] ${
                  state.mode === item.id
                    ? 'bg-sky-500/20 text-sky-300 font-semibold border border-sky-500/40'
                    : 'hover:bg-slate-800 text-slate-300 border border-transparent'
                }`}
              >
                <span>{item.label}</span>
                {state.mode === item.id && <span className="text-sky-400 font-bold">✓</span>}
              </button>
            ))}
          </div>

          {/* Footer note */}
          <div className="mt-3 pt-2 border-t border-slate-800/80 text-[10px] text-slate-400 flex items-center justify-between">
            <span className="text-slate-400 text-[10px]">
              Tabs &amp; output preserved seamlessly
            </span>
            <button
              onClick={() => setIsOpen(false)}
              className="text-sky-400 hover:text-sky-300 font-semibold"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
