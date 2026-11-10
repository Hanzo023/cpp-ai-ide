/**
 * Network Manager Service
 * Manages dynamic Online/Offline detection, network state changes,
 * latency measurement, and manual network override modes.
 */

export type NetworkMode = 'auto' | 'force-online' | 'force-offline';

export interface NetworkStatus {
  isOnline: boolean;
  effectiveMode: 'online' | 'offline';
  preference: NetworkMode;
  latencyMs: number | null;
  lastChecked: number;
}

type NetworkListener = (status: NetworkStatus) => void;

class NetworkManager {
  private preference: NetworkMode = 'auto';
  private isDeviceOnline: boolean =
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true;
  private lastReportedOnline: boolean =
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true;
  private lastReportedPreference: NetworkMode = 'auto';
  private latencyMs: number | null = null;
  private lastChecked: number = Date.now();
  private listeners: Set<NetworkListener> = new Set();
  private pingTimer: any = null;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const savedPref = localStorage.getItem('cpp_studio_network_pref') as NetworkMode;
        if (savedPref && ['auto', 'force-online', 'force-offline'].includes(savedPref)) {
          this.preference = savedPref;
        }
      } catch {}

      window.addEventListener('online', this.handleOnline);
      window.addEventListener('offline', this.handleOffline);

      // Periodic lightweight connectivity check
      this.checkConnection();
      this.pingTimer = setInterval(() => {
        this.checkConnection();
      }, 30000);
    }
  }

  private handleOnline = () => {
    this.isDeviceOnline = true;
    this.checkConnection();
  };

  private handleOffline = () => {
    this.isDeviceOnline = false;
    this.latencyMs = null;
    this.lastChecked = Date.now();
    this.notify();
  };

  public getStatus(): NetworkStatus {
    const isOnline = this.preference === 'force-online'
      ? true
      : this.preference === 'force-offline'
      ? false
      : this.isDeviceOnline;

    return {
      isOnline,
      effectiveMode: isOnline ? 'online' : 'offline',
      preference: this.preference,
      latencyMs: this.latencyMs,
      lastChecked: this.lastChecked,
    };
  }

  public setPreference(mode: NetworkMode) {
    this.preference = mode;
    try {
      localStorage.setItem('cpp_studio_network_pref', mode);
    } catch {}
    this.notify(true);
    if (mode !== 'force-offline') {
      this.checkConnection();
    }
  }

  public async checkConnection(): Promise<NetworkStatus> {
    if (this.preference === 'force-offline') {
      this.latencyMs = null;
      this.lastChecked = Date.now();
      const status = this.getStatus();
      this.notify();
      return status;
    }

    const browserOnline =
      typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true;
    if (!browserOnline) {
      this.isDeviceOnline = false;
      this.latencyMs = null;
      this.lastChecked = Date.now();
      const status = this.getStatus();
      this.notify();
      return status;
    }

    const startTime = performance.now();
    try {
      // Test lightweight connection: first try local server health, then fallback to public DNS
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);

      const targetUrl = typeof window !== 'undefined' && window.location.origin
        ? `${window.location.origin}/api/health?_t=${Date.now()}`
        : `https://www.gstatic.com/generate_204?_t=${Date.now()}`;

      await fetch(targetUrl, {
        method: 'HEAD',
        mode: 'no-cors',
        cache: 'no-store',
        signal: controller.signal,
      }).catch(() => null);

      clearTimeout(timeoutId);

      this.latencyMs = Math.round(performance.now() - startTime);
      this.isDeviceOnline = true;
    } catch {
      // If ping check threw or timed out but browser reports online, maintain online to avoid flapping
      if (this.preference === 'auto') {
        this.isDeviceOnline = browserOnline;
      }
      this.latencyMs = null;
    }

    this.lastChecked = Date.now();
    const status = this.getStatus();
    this.notify();
    return status;
  }

  public subscribe(listener: NetworkListener): () => void {
    this.listeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(force = false) {
    const status = this.getStatus();
    const isOnlineChanged = status.isOnline !== this.lastReportedOnline;
    const prefChanged = status.preference !== this.lastReportedPreference;
    if (!force && !isOnlineChanged && !prefChanged) {
      return;
    }
    this.lastReportedOnline = status.isOnline;
    this.lastReportedPreference = status.preference;
    for (const listener of this.listeners) {
      try {
        listener(status);
      } catch (err) {
        console.error('Network listener error:', err);
      }
    }
  }

  public destroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
      window.removeEventListener('offline', this.handleOffline);
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
      }
    }
    this.listeners.clear();
  }
}

export const networkManager = new NetworkManager();
