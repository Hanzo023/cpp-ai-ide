import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CapabilitiesResponse } from '../../shared/types';
import { StepMemoryTab } from '../../src/components/dock/StepMemoryTab';
import {
  getStepDebugAvailability,
  isTransientStepDebugState,
  resolveStepDebugCapabilities,
} from '../../src/hooks/useDebugger';
import type { UseDebuggerResult } from '../../src/types/workbench';

function makeCapabilities(overrides?: {
  hostingMode?: CapabilitiesResponse['hostingMode'];
  cppAvailable?: boolean;
  cppSupportsDebug?: boolean;
  cppNote?: string;
}): CapabilitiesResponse {
  return {
    hostingMode: overrides?.hostingMode ?? 'docker',
    publicCloudMode: (overrides?.hostingMode ?? 'docker') === 'docker',
    diskWorkspaceAvailable: false,
    sandboxAvailable: true,
    platform: 'linux',
    cppStandards: ['c++17', 'c++20', 'c++23', 'c++26'],
    defaultCppStandard: 'c++23',
    languages: [
      {
        id: 'cpp',
        available: overrides?.cppAvailable ?? true,
        version: overrides?.cppAvailable === false ? undefined : '12.2.0',
        binary: 'g++',
        executionMode: overrides?.cppAvailable === false ? 'worker' : 'native',
        supportsDebug: overrides?.cppSupportsDebug ?? (overrides?.cppAvailable ?? true),
        supportsAssembly: overrides?.cppAvailable ?? true,
        note: overrides?.cppNote ?? 'GCC g++ + GDB/MI',
      },
    ],
    aiServerKeysConfigured: {
      gemini: true,
      anthropic: false,
      openai: false,
      ollama: false,
    },
  };
}

function makeIdleDebuggerState(error: string | null = null): UseDebuggerResult {
  return {
    status: error ? 'error' : 'idle',
    snapshots: [],
    currentStepIndex: 0,
    currentSnapshot: null,
    breakpoints: [],
    isPlaying: false,
    error,
    diagnostics: [],
    exitMessage: null,
    stdout: '',
    stderr: '',
    startDebug: vi.fn(async () => {}),
    stepOver: vi.fn(async () => {}),
    stepInto: vi.fn(async () => {}),
    stepOut: vi.fn(async () => {}),
    continueExec: vi.fn(async () => {}),
    jumpToStep: vi.fn(),
    togglePlay: vi.fn(),
    toggleBreakpoint: vi.fn(),
    sendDebugStdin: vi.fn(),
    stopDebug: vi.fn(async () => {}),
    resetDebug: vi.fn(),
  };
}

describe('Step debugger stale-capability recovery & retry UX', () => {
  it('classifies missing_compiler, missing_gdb, loading, and unreachable as transient retryable states', () => {
    expect(isTransientStepDebugState('missing_compiler')).toBe(true);
    expect(isTransientStepDebugState('missing_gdb')).toBe(true);
    expect(isTransientStepDebugState('loading')).toBe(true);
    expect(isTransientStepDebugState('unreachable')).toBe(true);
    expect(isTransientStepDebugState('offline')).toBe(false);
    expect(isTransientStepDebugState('unsupported')).toBe(false);
    expect(isTransientStepDebugState('ready')).toBe(false);
  });

  it('re-probes /api/capabilities?refresh=true and recovers when initial capabilities had stale "Server g++ unavailable"', async () => {
    const staleCaps = makeCapabilities({
      hostingMode: 'docker',
      cppAvailable: false,
      cppSupportsDebug: false,
      cppNote: 'Server g++ unavailable',
    });
    const healthyCaps = makeCapabilities({
      hostingMode: 'docker',
      cppAvailable: true,
      cppSupportsDebug: true,
      cppNote: 'GCC g++ + GDB/MI',
    });

    const staleCheck = getStepDebugAvailability('cpp', staleCaps, true);
    expect(staleCheck.available).toBe(false);
    expect(staleCheck.state).toBe('missing_compiler');

    const fetchFresh = vi.fn(async () => healthyCaps);
    const resolved = await resolveStepDebugCapabilities('cpp', staleCaps, true, fetchFresh);

    expect(fetchFresh).toHaveBeenCalledTimes(1);
    expect(resolved.refreshed).toBe(true);
    expect(resolved.availability.available).toBe(true);
    expect(resolved.availability.state).toBe('ready');
    expect(resolved.capabilities).toBe(healthyCaps);
  });

  it('keeps genuine missing_compiler error when refreshed capabilities still confirm g++ is absent', async () => {
    const missingCaps = makeCapabilities({
      hostingMode: 'docker',
      cppAvailable: false,
      cppSupportsDebug: false,
      cppNote: 'Server g++ unavailable (ENOENT (binary not found))',
    });

    const fetchFresh = vi.fn(async () => missingCaps);
    const resolved = await resolveStepDebugCapabilities('cpp', missingCaps, true, fetchFresh);

    expect(fetchFresh).toHaveBeenCalledTimes(1);
    expect(resolved.availability.available).toBe(false);
    expect(resolved.availability.state).toBe('missing_compiler');
    expect(resolved.availability.reason).toContain('ENOENT');
  });

  it('does NOT call fetchCapabilities when offline (browser-only) or unsupported language', async () => {
    const offlineCaps = makeCapabilities({ hostingMode: 'browser-only' });
    const fetchFresh = vi.fn(async () => makeCapabilities());

    const offlineResult = await resolveStepDebugCapabilities('cpp', offlineCaps, true, fetchFresh);
    expect(offlineResult.availability.state).toBe('offline');
    expect(offlineResult.refreshed).toBe(false);
    expect(fetchFresh).not.toHaveBeenCalled();

    const unsupportedResult = await resolveStepDebugCapabilities(
      'python',
      makeCapabilities(),
      true,
      fetchFresh
    );
    expect(unsupportedResult.availability.state).toBe('unsupported');
    expect(unsupportedResult.refreshed).toBe(false);
    expect(fetchFresh).not.toHaveBeenCalled();
  });

  it('keeps StepMemoryTab Start/Retry button enabled on stale missing_compiler so user can retry immediately', () => {
    const staleCaps = makeCapabilities({
      hostingMode: 'docker',
      cppAvailable: false,
      cppSupportsDebug: false,
      cppNote: 'Server g++ unavailable',
    });

    const html = renderToStaticMarkup(
      React.createElement(StepMemoryTab, {
        dbg: makeIdleDebuggerState(
          'Step debugging unavailable: g++ compiler is not installed on this backend host. Server g++ unavailable'
        ),
        onStartDebug: () => {},
        activeLanguage: 'cpp',
        capabilities: staleCaps,
        capabilitiesResolved: true,
      })
    );

    expect(html).toContain('data-testid="step-memory-start-btn"');
    expect(html).toContain('Retry Step Debugger');
    expect(html).not.toMatch(/data-testid="step-memory-start-btn"[^>]*\sdisabled(?:=""|(?=\s|>))/);
  });

  it('keeps StepMemoryTab Start button disabled in offline browser-only mode', () => {
    const offlineCaps = makeCapabilities({ hostingMode: 'browser-only' });

    const html = renderToStaticMarkup(
      React.createElement(StepMemoryTab, {
        dbg: makeIdleDebuggerState(null),
        onStartDebug: () => {},
        activeLanguage: 'cpp',
        capabilities: offlineCaps,
        capabilitiesResolved: true,
      })
    );

    expect(html).toMatch(/data-testid="step-memory-start-btn"[^>]*\sdisabled(?:=""|(?=\s|>))/);
  });
});
