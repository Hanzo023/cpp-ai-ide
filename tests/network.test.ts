import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { networkManager } from '../src/services/networkManager';

describe('NetworkManager notifications and stability', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not spam listener when connection status is unchanged', async () => {
    const listener = vi.fn();
    const unsubscribe = networkManager.subscribe(listener);

    // Initial subscriber receives current state exactly once
    expect(listener).toHaveBeenCalledTimes(1);

    // Calling checkConnection when already online should NOT fire duplicate notification
    await networkManager.checkConnection();
    expect(listener).toHaveBeenCalledTimes(1);

    // Fast-forward 2 minutes (multiple ping intervals)
    await vi.advanceTimersByTimeAsync(120000);
    // Still shouldn't spam because status never changed
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it('notifies subscribers when preference explicitly changes', () => {
    const listener = vi.fn();
    const unsubscribe = networkManager.subscribe(listener);

    expect(listener).toHaveBeenCalledTimes(1);

    networkManager.setPreference('force-offline');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener.mock.calls[1][0].isOnline).toBe(false);

    networkManager.setPreference('auto');
    expect(listener).toHaveBeenCalledTimes(3);

    unsubscribe();
  });
});
