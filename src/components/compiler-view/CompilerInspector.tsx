import React, { useState } from 'react';
import {
  Code,
  Network,
  Table as TableIcon,
  Search,
  ChevronRight,
  ChevronDown,
} from 'lucide-react';
import { Token, ASTNode, ScopeInfo, SymbolEntry } from '../../types';

interface CompilerInspectorProps {
  tokens: Token[];
  ast: ASTNode | null;
  scopes: ScopeInfo[];
  symbolTable: SymbolEntry[];
}

export const CompilerInspector: React.FC<CompilerInspectorProps> = ({
  tokens,
  ast,
  scopes,
  symbolTable,
}) => {
  const [activeTab, setActiveTab] = useState<'tokens' | 'ast' | 'symbols'>('ast');
  const [tokenSearch, setTokenSearch] = useState('');

  const filteredTokens = tokens.filter(
    (t) =>
      t.type.toLowerCase().includes(tokenSearch.toLowerCase()) ||
      t.value.toLowerCase().includes(tokenSearch.toLowerCase())
  );

  return (
    <div className="flex flex-col h-full bg-ide-surface border-t border-ide-border select-none text-xs">
      {/* Header Tabs */}
      <div className="flex items-center justify-between px-3 border-b border-ide-border bg-ide-header/80">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setActiveTab('ast')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition ${
              activeTab === 'ast'
                ? 'border-ide-accent text-ide-accent bg-ide-surface'
                : 'border-transparent text-ide-muted hover:text-ide-text'
            }`}
          >
            <Network size={14} />
            AST Tree Visualizer
          </button>

          <button
            onClick={() => setActiveTab('tokens')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition ${
              activeTab === 'tokens'
                ? 'border-ide-accent text-ide-accent bg-ide-surface'
                : 'border-transparent text-ide-muted hover:text-ide-text'
            }`}
          >
            <Code size={14} />
            Tokens Stream ({tokens.length})
          </button>

          <button
            onClick={() => setActiveTab('symbols')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition ${
              activeTab === 'symbols'
                ? 'border-ide-accent text-ide-accent bg-ide-surface'
                : 'border-transparent text-ide-muted hover:text-ide-text'
            }`}
          >
            <TableIcon size={14} />
            Symbol Table ({symbolTable.length})
          </button>
        </div>

        {activeTab === 'tokens' && (
          <div className="flex items-center gap-1 bg-ide-bg px-2 py-0.5 rounded border border-ide-border">
            <Search size={12} className="text-ide-muted" />
            <input
              type="text"
              placeholder="Filter tokens..."
              value={tokenSearch}
              onChange={(e) => setTokenSearch(e.target.value)}
              className="bg-transparent border-none text-[11px] text-ide-text focus:outline-none w-28"
            />
          </div>
        )}
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-auto p-3 bg-ide-bg font-mono">
        {/* TAB 1: AST VISUALIZER */}
        {activeTab === 'ast' && (
          <div>
            {ast ? (
              <ASTNodeItem node={ast} name="root" isRoot={true} />
            ) : (
              <div className="text-ide-muted italic">No AST generated yet. Click Compile or Run.</div>
            )}
          </div>
        )}

        {/* TAB 2: TOKENS STREAM */}
        {activeTab === 'tokens' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-ide-border text-ide-muted text-[11px]">
                  <th className="py-1.5 px-2">#</th>
                  <th className="py-1.5 px-2">Token Type</th>
                  <th className="py-1.5 px-2">Value</th>
                  <th className="py-1.5 px-2">Line:Col</th>
                  <th className="py-1.5 px-2">Length</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ide-border/40">
                {filteredTokens.map((t, idx) => (
                  <tr key={idx} className="hover:bg-ide-hover/50">
                    <td className="py-1 px-2 text-ide-muted">{idx + 1}</td>
                    <td className="py-1 px-2 text-ide-accent font-semibold">{t.type}</td>
                    <td className="py-1 px-2 text-ide-text">
                      <span className="bg-ide-surface px-1.5 py-0.5 rounded border border-ide-border text-[11px]">
                        {t.value === '\n' ? '\\n' : t.value || '<EOF>'}
                      </span>
                    </td>
                    <td className="py-1 px-2 text-ide-muted">
                      {t.line}:{t.column}
                    </td>
                    <td className="py-1 px-2 text-ide-muted">{t.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 3: SYMBOL TABLE */}
        {activeTab === 'symbols' && (
          <div className="space-y-4">
            {scopes.map((scope) => (
              <div key={scope.id} className="border border-ide-border rounded p-2.5 bg-ide-surface/50">
                <div className="flex items-center justify-between border-b border-ide-border pb-1.5 mb-2">
                  <span className="font-semibold text-ide-accent">
                    {scope.name} (Depth: {scope.depth})
                  </span>
                  <span className="text-[10px] text-ide-muted">ID: {scope.id}</span>
                </div>

                {scope.symbols.length === 0 ? (
                  <div className="text-ide-muted italic text-[11px]">No symbols declared in this scope.</div>
                ) : (
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-ide-border/60 text-ide-muted text-[10px]">
                        <th className="py-1 px-1">Identifier</th>
                        <th className="py-1 px-1">Data Type</th>
                        <th className="py-1 px-1">Kind</th>
                        <th className="py-1 px-1">Declared Line</th>
                        <th className="py-1 px-1">Simulated Address</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ide-border/30">
                      {scope.symbols.map((sym, i) => (
                        <tr key={i} className="hover:bg-ide-hover/40">
                          <td className="py-1 px-1 text-ide-text font-bold">{sym.name}</td>
                          <td className="py-1 px-1 text-ide-warning">{sym.dataType}</td>
                          <td className="py-1 px-1 text-ide-muted">{sym.kind}</td>
                          <td className="py-1 px-1 text-ide-muted">{sym.lineDeclared}</td>
                          <td className="py-1 px-1 text-ide-accent text-[11px]">
                            {sym.memoryAddress || '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// Recursive AST Node Component
const ASTNodeItem: React.FC<{ node: any; name?: string; isRoot?: boolean }> = ({
  node,
  name,
  isRoot = false,
}) => {
  const [expanded, setExpanded] = useState(true);

  if (!node || typeof node !== 'object') {
    return (
      <div className="flex items-center gap-1.5 py-0.5 text-xs text-ide-muted">
        {name && <span className="text-ide-muted">{name}:</span>}
        <span className="text-ide-text">{String(node)}</span>
      </div>
    );
  }

  const isASTNode = Boolean(node.type);
  const keys = Object.keys(node).filter((k) => k !== 'line' && k !== 'column' && k !== 'type');

  return (
    <div className={`ml-3 border-l border-ide-border/50 pl-2 py-0.5 ${isRoot ? 'ml-0 border-none' : ''}`}>
      <div
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1.5 cursor-pointer hover:bg-ide-hover/50 py-0.5 px-1 rounded transition text-xs"
      >
        {keys.length > 0 ? (
          expanded ? (
            <ChevronDown size={13} className="text-ide-muted" />
          ) : (
            <ChevronRight size={13} className="text-ide-muted" />
          )
        ) : (
          <span className="w-3" />
        )}

        {name && <span className="text-ide-muted text-[11px]">{name}:</span>}

        {isASTNode ? (
          <span className="px-1.5 py-0.2 rounded bg-ide-accent/15 text-ide-accent font-semibold text-[11px]">
            {node.type}
          </span>
        ) : Array.isArray(node) ? (
          <span className="text-ide-warning text-[11px]">Array[{node.length}]</span>
        ) : (
          <span className="text-ide-text text-[11px]">Object</span>
        )}

        {node.line && (
          <span className="text-[10px] text-ide-muted ml-auto font-mono">
            L{node.line}:{node.column}
          </span>
        )}
      </div>

      {expanded && (
        <div className="space-y-0.5">
          {keys.map((key) => (
            <ASTNodeItem key={key} name={key} node={node[key]} />
          ))}
        </div>
      )}
    </div>
  );
};
