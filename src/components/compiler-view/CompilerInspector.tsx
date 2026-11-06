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
  onHoverLine?: (line: number | null) => void;
}

export const CompilerInspector: React.FC<CompilerInspectorProps> = ({
  tokens,
  ast,
  scopes,
  symbolTable,
  onHoverLine,
}) => {
  const [activeTab, setActiveTab] = useState<'tokens' | 'ast' | 'symbols'>('ast');
  const [tokenSearch, setTokenSearch] = useState('');

  const filteredTokens = tokens.filter(
    (t) =>
      t.type.toLowerCase().includes(tokenSearch.toLowerCase()) ||
      t.value.toLowerCase().includes(tokenSearch.toLowerCase())
  );

  return (
    <div className="flex flex-col h-full bg-ide-bg text-ide-text select-none text-xs font-sans">
      {/* Header */}
      <div className="flex items-center justify-between px-3 border-b border-ide-border bg-ide-header/90 backdrop-blur-md">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setActiveTab('ast')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition ${
              activeTab === 'ast'
                ? 'border-ide-accent text-ide-accent bg-ide-bg'
                : 'border-transparent text-ide-muted hover:text-ide-text'
            }`}
          >
            <Network size={13} />
            AST Tree Visualizer
          </button>

          <button
            onClick={() => setActiveTab('tokens')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition ${
              activeTab === 'tokens'
                ? 'border-ide-accent text-ide-accent bg-ide-bg'
                : 'border-transparent text-ide-muted hover:text-ide-text'
            }`}
          >
            <Code size={13} />
            Tokens Stream ({tokens.length})
          </button>

          <button
            onClick={() => setActiveTab('symbols')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition ${
              activeTab === 'symbols'
                ? 'border-ide-accent text-ide-accent bg-ide-bg'
                : 'border-transparent text-ide-muted hover:text-ide-text'
            }`}
          >
            <TableIcon size={13} />
            Symbol Table ({symbolTable.length})
          </button>
        </div>

        {activeTab === 'tokens' && (
          <div className="flex items-center gap-1.5 bg-ide-surface px-2.5 py-1 rounded-lg border border-ide-border">
            <Search size={11} className="text-ide-muted" />
            <input
              type="text"
              placeholder="Search tokens..."
              value={tokenSearch}
              onChange={(e) => setTokenSearch(e.target.value)}
              className="bg-transparent border-none text-[11px] text-ide-text focus:outline-none w-32 font-mono"
            />
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-auto p-3.5 bg-ide-bg font-mono">
        {/* TAB 1: AST VISUALIZER */}
        {activeTab === 'ast' && (
          <div>
            {ast ? (
              <ASTNodeItem node={ast} name="root" isRoot={true} onHoverLine={onHoverLine} />
            ) : (
              <div className="text-ide-muted italic text-xs">No AST generated yet. Click Run or Compile.</div>
            )}
          </div>
        )}

        {/* TAB 2: TOKENS */}
        {activeTab === 'tokens' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-ide-border text-ide-muted text-[11px]">
                  <th className="py-2 px-2.5">#</th>
                  <th className="py-2 px-2.5">Token Type</th>
                  <th className="py-2 px-2.5">Value</th>
                  <th className="py-2 px-2.5">Line:Col</th>
                  <th className="py-2 px-2.5">Length</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {filteredTokens.map((t, idx) => (
                  <tr
                    key={idx}
                    onMouseEnter={() => onHoverLine && onHoverLine(t.line)}
                    onMouseLeave={() => onHoverLine && onHoverLine(null)}
                    className="hover:bg-white/[0.04] transition cursor-pointer"
                  >
                    <td className="py-1 px-2.5 text-[#8b949e]">{idx + 1}</td>
                    <td className="py-1 px-2.5 text-ide-accent font-semibold">{t.type}</td>
                    <td className="py-1 px-2.5 text-white">
                      <span className="bg-[#111726] px-1.5 py-0.5 rounded border border-white/[0.08] text-[11px]">
                        {t.value === '\n' ? '\\n' : t.value || '<EOF>'}
                      </span>
                    </td>
                    <td className="py-1 px-2.5 text-[#8b949e]">
                      {t.line}:{t.column}
                    </td>
                    <td className="py-1 px-2.5 text-[#8b949e]">{t.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 3: SYMBOLS */}
        {activeTab === 'symbols' && (
          <div className="space-y-4">
            {scopes.map((scope) => (
              <div key={scope.id} className="border border-white/[0.08] rounded-xl p-3 bg-[#111726]/60 backdrop-blur-md">
                <div className="flex items-center justify-between border-b border-white/[0.07] pb-2 mb-2 font-sans">
                  <span className="font-bold text-ide-accent">
                    {scope.name} (Scope Depth: {scope.depth})
                  </span>
                  <span className="text-[10px] text-[#8b949e] font-mono">ID: {scope.id}</span>
                </div>

                {scope.symbols.length === 0 ? (
                  <div className="text-[#8b949e] italic text-[11px]">No symbols declared in this scope.</div>
                ) : (
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-white/[0.06] text-[#8b949e] text-[10px]">
                        <th className="py-1.5 px-2">Identifier</th>
                        <th className="py-1.5 px-2">Type</th>
                        <th className="py-1.5 px-2">Kind</th>
                        <th className="py-1.5 px-2">Line</th>
                        <th className="py-1.5 px-2">Simulated Address</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04]">
                      {scope.symbols.map((sym, i) => (
                        <tr key={i} className="hover:bg-white/[0.03]">
                          <td className="py-1 px-2 text-white font-bold">{sym.name}</td>
                          <td className="py-1 px-2 text-ide-warning">{sym.dataType}</td>
                          <td className="py-1 px-2 text-[#8b949e]">{sym.kind}</td>
                          <td className="py-1 px-2 text-[#8b949e]">{sym.lineDeclared}</td>
                          <td className="py-1 px-2 text-ide-accent text-[11px]">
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

// Recursive AST Node Component with Hover-to-Highlight in Monaco
const ASTNodeItem: React.FC<{
  node: any;
  name?: string;
  isRoot?: boolean;
  onHoverLine?: (line: number | null) => void;
}> = ({ node, name, isRoot = false, onHoverLine }) => {
  const [expanded, setExpanded] = useState(true);

  if (!node || typeof node !== 'object') {
    return (
      <div className="flex items-center gap-1.5 py-0.5 text-xs text-[#8b949e]">
        {name && <span className="text-[#8b949e]">{name}:</span>}
        <span className="text-white">{String(node)}</span>
      </div>
    );
  }

  const isASTNode = Boolean(node.type);
  const keys = Object.keys(node).filter((k) => k !== 'line' && k !== 'column' && k !== 'type');

  return (
    <div className={`ml-3 border-l border-white/[0.06] pl-2.5 py-0.5 ${isRoot ? 'ml-0 border-none' : ''}`}>
      <div
        onClick={() => setExpanded(!expanded)}
        onMouseEnter={() => node.line && onHoverLine && onHoverLine(node.line)}
        onMouseLeave={() => onHoverLine && onHoverLine(null)}
        className="flex items-center gap-1.5 cursor-pointer hover:bg-white/[0.05] py-1 px-1.5 rounded-lg transition text-xs group"
      >
        {keys.length > 0 ? (
          expanded ? (
            <ChevronDown size={13} className="text-[#8b949e] group-hover:text-white" />
          ) : (
            <ChevronRight size={13} className="text-[#8b949e] group-hover:text-white" />
          )
        ) : (
          <span className="w-3" />
        )}

        {name && <span className="text-[#8b949e] text-[11px]">{name}:</span>}

        {isASTNode ? (
          <span className="px-2 py-0.5 rounded-md bg-ide-accent/15 text-ide-accent font-semibold text-[11px] border border-ide-accent/25">
            {node.type}
          </span>
        ) : Array.isArray(node) ? (
          <span className="text-ide-warning text-[11px]">Array[{node.length}]</span>
        ) : (
          <span className="text-[#c9d1d9] text-[11px]">Object</span>
        )}

        {node.line && (
          <span className="text-[10px] text-[#8b949e] ml-auto font-mono bg-[#0d131f] px-1.5 py-0.2 rounded border border-white/[0.06]">
            L{node.line}:{node.column}
          </span>
        )}
      </div>

      {expanded && (
        <div className="space-y-0.5">
          {keys.map((key) => (
            <ASTNodeItem key={key} name={key} node={node[key]} onHoverLine={onHoverLine} />
          ))}
        </div>
      )}
    </div>
  );
};
