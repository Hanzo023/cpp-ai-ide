import type React from 'react';
import { RefreshCw, Sparkles } from 'lucide-react';
import {
  DEFAULT_GEMINI_CHAT_MODEL,
  GEMINI_MODELS,
  normalizeGeminiModel,
} from '@shared/geminiModels';
import type { AdminUnlockStatusResponse, CapabilitiesResponse } from '@shared/types';
import type { AISettings, AdminKeyLockState } from '@/types/workbench';
import { SettingsRow, SettingsSection, SettingsSelect } from './SettingsPrimitives';

export interface AiVaultTabProps {
  aiSettings: AISettings;
  onUpdateAiSettings: (partial: Partial<AISettings>) => void;
  capabilities: CapabilitiesResponse | null;
  onRefreshCapabilities?: () => void;
  adminKeyLock?: AdminKeyLockState | null;
  onUnlockAdminKey?: (password: string) => Promise<AdminUnlockStatusResponse>;
  onLockAdminKey?: () => Promise<AdminUnlockStatusResponse>;
}

const GEMINI_MODEL_OPTIONS = GEMINI_MODELS.map(({ value, label }) => ({ value, label }));

export const AiVaultTab: React.FC<AiVaultTabProps> = ({
  aiSettings,
  onUpdateAiSettings,
  capabilities,
  onRefreshCapabilities,
}) => {
  const serverKeyConfigured = Boolean(capabilities?.aiServerKeysConfigured?.gemini);
  const currentModel = normalizeGeminiModel(aiSettings.model || DEFAULT_GEMINI_CHAT_MODEL);

  return (
    <div className="space-y-6">
      <SettingsSection
        title="Google Gemini Models"
        action={
          onRefreshCapabilities ? (
            <button
              type="button"
              onClick={onRefreshCapabilities}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:min-h-[30px]"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Refresh status</span>
            </button>
          ) : null
        }
      >
        <SettingsRow
          label="Default Model"
          description="Choose which free Gemini model powers chat, Auto-Fix, and code tutoring."
          control={
            <SettingsSelect
              testId="settings-ai-model-select"
              ariaLabel="Default Gemini Model"
              value={currentModel}
              options={GEMINI_MODEL_OPTIONS}
              onChange={(nextModel) =>
                onUpdateAiSettings({
                  provider: 'gemini',
                  model: normalizeGeminiModel(nextModel),
                  modelCustomized: true,
                })
              }
            />
          }
        />

        <SettingsRow
          label="Adaptive Thinking"
          description="Automatically adjusts reasoning depth based on your question, diagnostics, and attached files."
          control={
            <span
              data-testid="settings-adaptive-thinking-badge"
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-primary)]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
              <span>Auto</span>
            </span>
          }
        />

        <SettingsRow
          label="Server Gemini Access"
          description={
            serverKeyConfigured
              ? 'Free Google AI Studio key is active on the server for all users.'
              : 'No server GEMINI_API_KEY detected yet. Add GEMINI_API_KEY to your server .env file.'
          }
          control={
            <span
              data-testid="settings-server-gemini-status"
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[12px] font-medium"
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${
                  serverKeyConfigured ? 'bg-[var(--status-success)]' : 'bg-[var(--text-muted)]'
                }`}
              />
              <span
                className={
                  serverKeyConfigured ? 'text-[var(--status-success)]' : 'text-[var(--text-muted)]'
                }
              >
                {serverKeyConfigured ? 'Connected' : 'Not Configured'}
              </span>
            </span>
          }
        />
      </SettingsSection>
    </div>
  );
};
