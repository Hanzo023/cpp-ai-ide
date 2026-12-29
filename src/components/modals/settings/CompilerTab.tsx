import type React from 'react';
import { RefreshCw } from 'lucide-react';
import { CPP_STANDARDS, PSEUDOCODE_DIALECTS } from '@shared/languages';
import type {
  BuildMode,
  CapabilitiesResponse,
  CheckerId,
  CppStandard,
  PseudocodeDialectId,
} from '@shared/types';
import {
  SettingsRow,
  SettingsSection,
  SettingsSwitchRow,
} from './SettingsPrimitives';

export interface CompilerTabProps {
  cppStandard: CppStandard;
  onSetCppStandard: (std: CppStandard) => void;
  buildMode: BuildMode;
  onSetBuildMode: (mode: BuildMode) => void;
  pseudocodeDialect: PseudocodeDialectId;
  onSetPseudocodeDialect: (dialect: PseudocodeDialectId) => void;
  capabilities: CapabilitiesResponse | null;
  onRefreshCapabilities?: () => void;
  deepCheck: boolean;
  onSetDeepCheck?: (enabled: boolean) => void;
  strictMode: boolean;
  onSetStrictMode?: (enabled: boolean) => void;
}

const CHECKER_CAPABILITY_LIST: Array<{ id: CheckerId; label: string }> = [
  { id: 'cppcheck', label: 'cppcheck' },
  { id: 'ccache', label: 'ccache' },
  { id: 'fanalyzer', label: 'fanalyzer' },
  { id: 'asan', label: 'asan' },
  { id: 'ubsan', label: 'ubsan' },
  { id: 'tsan', label: 'tsan' },
  { id: 'pythonAst', label: 'pythonAst' },
  { id: 'ruff', label: 'ruff' },
  { id: 'tsc', label: 'tsc' },
  { id: 'biome', label: 'biome' },
  { id: 'html', label: 'html' },
  { id: 'sqlite', label: 'sqlite' },
  { id: 'pseudocode', label: 'pseudocode' },
  { id: 'dotnet', label: 'dotnet' },
  { id: 'java', label: 'java' },
  { id: 'go', label: 'go' },
  { id: 'rust', label: 'rust' },
  { id: 'shellcheck', label: 'shellcheck' },
];

export const CompilerTab: React.FC<CompilerTabProps> = ({
  cppStandard,
  onSetCppStandard,
  buildMode,
  onSetBuildMode,
  pseudocodeDialect,
  onSetPseudocodeDialect,
  capabilities,
  onRefreshCapabilities,
  deepCheck,
  onSetDeepCheck,
  strictMode,
  onSetStrictMode,
}) => {
  const cppCap = capabilities?.languages.find((l) => l.id === 'cpp');
  const gppLabel = cppCap?.available && cppCap.version ? `g++ ${cppCap.version}` : 'g++';

  return (
    <div className="space-y-5">
      <SettingsSection
        title="Compilation & Language Defaults"
        description="Configure native C/C++ build flags and pseudocode stepper dialect."
      >
        <SettingsRow
          label="Default C++ Standard"
          description={`Passed as -std=flag to ${gppLabel}`}
          control={
            <select
              aria-label="Default C++ Standard"
              value={cppStandard}
              onChange={(e) => onSetCppStandard(e.target.value as CppStandard)}
              className="min-h-[44px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] md:min-h-[32px]"
            >
              {CPP_STANDARDS.map((std) => (
                <option key={std.id} value={std.id}>
                  {std.label} ({std.flag})
                </option>
              ))}
            </select>
          }
        />

        <SettingsRow
          label="C/C++ Build Scope"
          description="Single compiles active entry; Multi links all workspace .cpp/.c units"
          control={
            <select
              aria-label="C/C++ Build Scope"
              value={buildMode}
              onChange={(e) => onSetBuildMode(e.target.value as BuildMode)}
              className="min-h-[44px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] md:min-h-[32px]"
            >
              <option value="single">Single Entry File</option>
              <option value="multi">Multi-File Project</option>
            </select>
          }
        />

        <SettingsRow
          label="Pseudocode Dialect"
          description="Syntax rules & stepper preset for .pseudo / .algo files"
          control={
            <select
              aria-label="Pseudocode Dialect"
              value={pseudocodeDialect}
              onChange={(e) => onSetPseudocodeDialect(e.target.value as PseudocodeDialectId)}
              className="min-h-[44px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] md:min-h-[32px]"
            >
              {PSEUDOCODE_DIALECTS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          }
        />
      </SettingsSection>

      <SettingsSection
        title="Polyglot Diagnostics"
        description="Auto-routes per language: Cppcheck / Python AST / tsc + Biome / SQL dry-run / HTML / Pseudocode."
        action={
          onRefreshCapabilities ? (
            <button
              type="button"
              onClick={onRefreshCapabilities}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[28px]"
            >
              <RefreshCw className="h-3 w-3 shrink-0" />
              <span>Re-probe</span>
            </button>
          ) : undefined
        }
      >
        <SettingsSwitchRow
          label="Deep Static Checks"
          description="Runs language-appropriate deep analyzers alongside compiler syntax checks"
          checked={deepCheck}
          testId="settings-deep-check-toggle"
          onToggle={() => onSetDeepCheck?.(!deepCheck)}
        />

        <SettingsSwitchRow
          label="Strict Mode"
          description="Enables strict C/C++ warnings (-Wpedantic -Wconversion -Wshadow) and TS strict mode"
          checked={strictMode}
          testId="settings-strict-mode-toggle"
          onToggle={() => onSetStrictMode?.(!strictMode)}
        />

        <div className="space-y-2 p-4">
          <div className="text-xs font-medium text-[var(--text-secondary)]">
            Detected Checkers &amp; Sanitizers
          </div>
          <div data-testid="settings-checker-pills" className="flex flex-wrap gap-1.5">
            {CHECKER_CAPABILITY_LIST.map(({ id, label }) => {
              const cap = capabilities?.checkers?.[id];
              const available = Boolean(cap?.available);
              const tooltip = cap
                ? [available ? 'Available' : 'Unavailable', cap.version, cap.note]
                    .filter(Boolean)
                    .join(' · ')
                : 'Pending server capability probe';

              return (
                <span
                  key={id}
                  title={tooltip}
                  data-testid={`checker-pill-${id}`}
                  style={
                    available
                      ? {
                          color: 'var(--status-success)',
                          borderColor:
                            'color-mix(in srgb, var(--status-success) 45%, var(--border-subtle))',
                          backgroundColor:
                            'color-mix(in srgb, var(--status-success) 10%, transparent)',
                        }
                      : undefined
                  }
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] leading-tight ${
                    available
                      ? ''
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${
                      available ? 'bg-[var(--status-success)]' : 'bg-[var(--text-muted)]'
                    }`}
                  />
                  <span>{label}</span>
                </span>
              );
            })}
          </div>
        </div>
      </SettingsSection>
    </div>
  );
};
