import React from 'react';
import { Code2, FolderTree, MessageSquareCode, Terminal } from 'lucide-react';
import type { MobileNavTab } from '@/types/workbench';

interface MobileNavProps {
  activeTab: MobileNavTab;
  onSelectTab: (tab: MobileNavTab) => void;
  problemCount: number;
  foreignCount: number;
  isRunning: boolean;
  isAiStreaming: boolean;
}

const NAV_ITEMS: Array<{ id: MobileNavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'code', label: 'Code', icon: Code2 },
  { id: 'console', label: 'Console', icon: Terminal },
  { id: 'ai', label: 'AI', icon: MessageSquareCode },
  { id: 'files', label: 'Files', icon: FolderTree },
];

export const MobileNav: React.FC<MobileNavProps> = ({
  activeTab,
  onSelectTab,
  problemCount,
  foreignCount,
  isRunning,
  isAiStreaming,
}) => {
  return (
    <nav
      aria-label="Mobile workspace navigation"
      data-testid="mobile-nav"
      className="md:hidden shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid h-[52px] grid-cols-4">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          const showProblemBadge = id === 'console' && (problemCount > 0 || foreignCount > 0);
          const showRunIndicator = id === 'console' && isRunning;
          const showAiIndicator = id === 'ai' && isAiStreaming;

          return (
            <button
              key={id}
              type="button"
              data-testid={`mobile-nav-${id}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelectTab(id)}
              className={`relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                active
                  ? 'text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {active && (
                <span className="absolute inset-x-4 top-0 h-[2px] bg-[var(--accent)]" />
              )}
              <span className="relative inline-flex items-center justify-center">
                <Icon className="h-4 w-4" />
                {showProblemBadge && (
                  <span
                    className={`ml-1 rounded px-1 font-mono text-[10px] leading-3 tabular-nums ${
                      problemCount > 0
                        ? 'bg-[var(--status-error)] text-[var(--accent-fg)]'
                        : 'bg-[var(--diag-foreign)] text-[var(--accent-fg)]'
                    }`}
                  >
                    {problemCount > 0 ? problemCount : foreignCount}
                  </span>
                )}
                {(showRunIndicator || showAiIndicator) && (
                  <span className="ml-1 h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
                )}
              </span>
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
