import type React from 'react';
import { RefreshCw } from 'lucide-react';
import { CPP_STANDARDS, PSEUDOCODE_DIALECTS } from '@shared/languages';
import type {
  BuildMode,
  CapabilitiesResponse,
  CheckerId,
  CppOptimizationLevel,
  CppSanitizerMode,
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
  cppOptimization?: CppOptimizationLevel;
  onSetCppOptimization?: (opt: CppOptimizationLevel) => void;
  cppSanitizer?: CppSanitizerMode;
  onSetCppSanitizer?: (san: CppSanitizerMode) => void;
  warningsAsErrors?: boolean;
  onSetWarningsAsErrors?: (enabled: boolean) => void;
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
  cppOptimization = 'O0',
  onSetCppOptimization,
  cppSanitizer = 'none',
  onSetCppSanitizer,
  warningsAsErrors = false,
  onSetWarningsAsErrors,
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
  const asanCap = capabilities?.checkers?.asan;
  const ubsanCap = capabilities?.checkers?.ubsan;
  const ubsanAvailable = Boolean(ubsanCap?.available);
  const asanUbsanAvailable = Boolean(asanCap?.available) && ubsanAvailable;
  const displayedSanitizer: CppSanitizerMode =
    cppSanitizer === 'asan_ubsan' && !asanUbsanAvailable
      ? ubsanAvailable
        ? 'ubsan'
        : 'none'
      : cppSanitizer === 'ubsan' && !ubsanAvailable
        ? 'none'
        : cppSanitizer;

  const ubsanUnavailableTip =
    ubsanCap?.note || 'UndefinedBehaviorSanitizer is unavailable on this host toolchain';
  const asanUnavailableTip = !asanCap?.available
    ? asanCap?.note || 'AddressSanitizer is unavailable on this host toolchain (requires libasan)'
    : ubsanUnavailableTip;

  const sanitizerDescription =
    !ubsanAvailable && !asanUbsanAvailable
      ? 'Unavailable on this host toolchain (requires libasan / libubsan runtime)'
      : 'Catch out-of-bounds memory errors and undefined behavior at runtime in Problems';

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
          label="Optimization Level"
          description="Codegen tier for C/C++ builds (-O0 fastest compile, -O2/-O3 optimized)"
          control={
            <SettingsSegmented<CppOptimizationLevel>
              ariaLabel="C/C++ optimization level"
              value={cppOptimization}
              onChange={(opt) => onSetCppOptimization?.(opt)}
              options={[
                {
                  id: 'O0',
                  label: '-O0',
                  testId: 'settings-opt-O0',
                  title: 'No optimization — fastest compile and predictable debugging',
                },
                {
                  id: 'O2',
                  label: '-O2',
                  testId: 'settings-opt-O2',
                  title: 'Standard release optimization',
                },
                {
                  id: 'O3',
                  label: '-O3',
                  testId: 'settings-opt-O3',
                  title: 'Aggressive optimization and vectorization',
                },
              ]}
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
              className="v3-glass-field min-h-[44px] rounded-[6px] px-3 py-1.5 text-xs transition-colors duration-150 md:min-h-[32px]"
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
              className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors duration-150 md:min-h-[28px] md:text-[12px]"
            >
              <RefreshCw className="h-3 w-3 shrink-0" strokeWidth={1.75} />
              <span>Re-probe</span>
            </button>
          ) : undefined
        }
      >
        <SettingsRow
          label="Memory & UB Sanitizers"
          description={sanitizerDescription}
          control={
            <SettingsSegmented<CppSanitizerMode>
              ariaLabel="Memory and undefined behavior sanitizers"
              value={displayedSanitizer}
              onChange={(mode) => onSetCppSanitizer?.(mode)}
              options={[
                {
                  id: 'none',
                  label: 'Off',
                  testId: 'settings-sanitizer-none',
                  title: 'Run without runtime sanitizer instrumentation',
                },
                {
                  id: 'ubsan',
                  label: 'UBSan',
                  testId: 'settings-sanitizer-ubsan',
                  disabled: !ubsanAvailable,
                  title: ubsanAvailable
                    ? 'UndefinedBehaviorSanitizer (-fsanitize=undefined -g1)'
                    : ubsanUnavailableTip,
                },
                {
                  id: 'asan_ubsan',
                  label: 'ASan + UBSan',
                  testId: 'settings-sanitizer-asan_ubsan',
                  disabled: !asanUbsanAvailable,
                  title: asanUbsanAvailable
                    ? 'AddressSanitizer + UndefinedBehaviorSanitizer (-fsanitize=address -fsanitize=undefined -g1)'
                    : asanUnavailableTip,
                },
              ]}
            />
          }
        />

        <SettingsSwitchRow
          label="Warnings as Errors (-Werror)"
          description="Treat -Wall -Wextra compiler warnings as build errors on C/C++ runs"
          checked={warningsAsErrors}
          testId="settings-werror-toggle"
          onToggle={() => onSetWarningsAsErrors?.(!warningsAsErrors)}
        />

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
                            'color-mix(in srgb, var(--status-success) 42%, var(--border-subtle))',
                          backgroundColor:
                            'color-mix(in srgb, var(--status-success) 10%, transparent)',
                        }
                      : undefined
                  }
                  className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2 py-0.5 font-mono text-[11.5px] tabular-nums leading-tight ${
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
