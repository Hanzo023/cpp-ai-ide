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
  SettingsSegmented,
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
    <div className="space-y-6">
      <SettingsSection title="Compilation & Language">
        <SettingsRow
          label="Default C++ Standard"
          description={`Flag passed to ${gppLabel}`}
          control={
            <SettingsSegmented<CppStandard>
              ariaLabel="Default C++ standard"
              value={cppStandard}
              onChange={onSetCppStandard}
              options={CPP_STANDARDS.map((std) => ({
                id: std.id,
                label: std.label,
              }))}
            />
          }
        />

        <SettingsRow
          label="C/C++ Build Scope"
          description="Compile active entry file or link all .cpp/.c units"
          control={
            <SettingsSegmented<BuildMode>
              ariaLabel="C/C++ build scope"
              value={buildMode}
              onChange={onSetBuildMode}
              options={[
                { id: 'single', label: 'Single File' },
                { id: 'multi', label: 'Multi-File' },
              ]}
            />
          }
        />

        <SettingsRow
          label="Pseudocode Dialect"
          description="Preset for .pseudo and .algo files"
          control={
            <select
              aria-label="Pseudocode Dialect"
              value={pseudocodeDialect}
              onChange={(e) => onSetPseudocodeDialect(e.target.value as PseudocodeDialectId)}
              className="v3-glass-field min-h-[44px] rounded-lg px-3 py-1.5 text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/45 md:min-h-[32px]"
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
        title="Diagnostics & Analyzers"
        action={
          onRefreshCapabilities ? (
            <button
              type="button"
              onClick={onRefreshCapabilities}
              className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/45 md:min-h-[28px] md:text-[12px]"
            >
              <RefreshCw className="h-3 w-3 shrink-0" />
              <span>Re-probe</span>
            </button>
          ) : undefined
        }
      >
        <SettingsSwitchRow
          label="Deep Static Checks"
          description="Run Cppcheck, Ruff, Biome, tsc, and SQL/HTML analyzers"
          checked={deepCheck}
          testId="settings-deep-check-toggle"
          onToggle={() => onSetDeepCheck?.(!deepCheck)}
        />

        <SettingsSwitchRow
          label="Strict Mode"
          description="Enable -Wpedantic -Wconversion -Wshadow and TS strict"
          checked={strictMode}
          testId="settings-strict-mode-toggle"
          onToggle={() => onSetStrictMode?.(!strictMode)}
        />

        <div className="space-y-2 py-3">
          <div className="text-xs font-medium text-[var(--text-secondary)]">
            Toolchain Checkers &amp; Sanitizers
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
                            'color-mix(in srgb, var(--status-success) 42%, var(--glass-border))',
                          backgroundColor:
                            'color-mix(in srgb, var(--status-success) 10%, transparent)',
                        }
                      : undefined
                  }
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11.5px] tabular-nums leading-tight ${
                    available
                      ? ''
                      : 'v3-glass-badge text-[var(--text-muted)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`size-1.5 rounded-full ${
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
