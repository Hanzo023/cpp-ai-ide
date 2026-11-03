import React, { useState } from 'react';
import {
  FileCode,
  FilePlus,
  Trash2,
  Edit2,
  Download,
  Folder,
  FolderOpen,
  Radio,
  HardDrive,
  Cloud,
  Plus,
  CheckCircle2,
} from 'lucide-react';
import { ProjectFile } from '../../types';

interface FileExplorerProps {
  files: ProjectFile[];
  activeFileId: string;
  onSelectFile: (file: ProjectFile) => void;
  onCreateFile: (fileName: string) => void;
  onDeleteFile: (fileName: string) => void;
  onRenameFile: (oldName: string, newName: string) => void;
  onExport: () => void;
  onOpenLocalFolder?: () => void;
  onOpenBridgeModal?: () => void;
  storageMode?: 'cloud' | 'local_fs' | 'bridge';
  bridgeConnected?: boolean;
}

export const FileExplorer: React.FC<FileExplorerProps> = ({
  files,
  activeFileId,
  onSelectFile,
  onCreateFile,
  onDeleteFile,
  onRenameFile,
  onExport,
  onOpenLocalFolder,
  onOpenBridgeModal,
  storageMode = 'cloud',
  bridgeConnected = false,
}) => {
  const [isCreating, setIsCreating] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFileName.trim()) return;
    const name = newFileName.endsWith('.cpp') || newFileName.endsWith('.h') || newFileName.endsWith('.hpp')
      ? newFileName.trim()
      : `${newFileName.trim()}.cpp`;
    onCreateFile(name);
    setNewFileName('');
    setIsCreating(false);
  };

  const handleRenameSubmit = (oldName: string) => {
    if (renameValue.trim() && renameValue !== oldName) {
      onRenameFile(oldName, renameValue.trim());
    }
    setRenamingId(null);
  };

  return (
    <div className="flex flex-col h-full bg-[#080d1a]/90 backdrop-blur-xl border-r border-white/[0.08] select-none text-xs font-sans">
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.08] bg-white/[0.02]">
        <div className="flex items-center gap-1.5 overflow-hidden">
          <Folder size={14} className="text-cyan-400 flex-shrink-0" />
          <span className="font-bold text-[11px] tracking-wider uppercase text-[#94a3b8] truncate">
            Workspace
          </span>
          {/* Storage Badge */}
          {storageMode === 'bridge' ? (
            <span
              className={`flex items-center gap-1 text-[9px] font-mono px-1.5 py-0.5 rounded-md border ${
                bridgeConnected
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
              }`}
              title={bridgeConnected ? 'Reverse WebSocket Bridge Active' : 'Bridge Disconnected'}
            >
              <Radio size={9} className={bridgeConnected ? 'animate-pulse' : ''} />
              Bridge
            </span>
          ) : storageMode === 'local_fs' ? (
            <span
              className="flex items-center gap-1 text-[9px] font-mono px-1.5 py-0.5 rounded-md bg-blue-500/10 text-blue-300 border border-blue-500/30"
              title="Native File System Access API Mounted"
            >
              <HardDrive size={9} />
              Local
            </span>
          ) : (
            <span
              className="flex items-center gap-1 text-[9px] font-mono px-1.5 py-0.5 rounded-md bg-white/[0.03] text-[#64748b] border border-white/[0.06]"
              title="Cloud Workspace"
            >
              <Cloud size={9} />
              Cloud
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {/* New File */}
          <button
            onClick={() => setIsCreating(true)}
            className="p-1.5 hover:bg-white/[0.08] rounded-lg text-[#94a3b8] hover:text-white transition"
            title="Create New C++ File"
          >
            <FilePlus size={13} />
          </button>

          {/* Mount Local Folder */}
          {onOpenLocalFolder && (
            <button
              onClick={onOpenLocalFolder}
              className="p-1.5 hover:bg-white/[0.08] rounded-lg text-[#94a3b8] hover:text-cyan-300 transition"
              title="Open Local Folder (Native File System Access)"
            >
              <FolderOpen size={13} />
            </button>
          )}

          {/* Pair Reverse Bridge */}
          {onOpenBridgeModal && (
            <button
              onClick={onOpenBridgeModal}
              className="p-1.5 hover:bg-white/[0.08] rounded-lg text-[#94a3b8] hover:text-emerald-300 transition"
              title="Pair Reverse WebSocket Local Machine Bridge"
            >
              <Radio size={13} />
            </button>
          )}

          {/* Download Active File */}
          <button
            onClick={onExport}
            disabled={!activeFileId}
            className="p-1.5 hover:bg-white/[0.08] rounded-lg text-[#94a3b8] hover:text-white transition disabled:opacity-40"
            title="Download Active File"
          >
            <Download size={13} />
          </button>
        </div>
      </div>

      {/* New File Input Form */}
      {isCreating && (
        <form onSubmit={handleCreateSubmit} className="p-2.5 border-b border-white/[0.08] bg-black/40">
          <input
            type="text"
            autoFocus
            placeholder="filename.cpp"
            value={newFileName}
            onChange={(e) => setNewFileName(e.target.value)}
            onBlur={() => setIsCreating(false)}
            className="w-full bg-[#050811] border border-cyan-500/50 text-white px-2.5 py-1.5 rounded-lg text-xs focus:outline-none font-mono focus:ring-1 focus:ring-cyan-400"
          />
        </form>
      )}

      {/* Files List */}
      <div className="flex-1 overflow-y-auto py-2">
        <div className="px-3.5 py-1 text-[10px] font-semibold text-[#64748b] uppercase tracking-wider flex items-center justify-between">
          <span>Source Files ({files.length})</span>
          {files.length > 0 && (
            <span className="text-[9px] font-mono text-[#475569]">UTF-8</span>
          )}
        </div>

        {files.length === 0 ? (
          <div className="px-4 py-8 text-center text-[#64748b] space-y-3">
            <p className="text-xs">No files in workspace.</p>
            <div className="space-y-1.5">
              <button
                onClick={() => onCreateFile('main.cpp')}
                className="w-full py-1.5 px-2.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-[11px] font-medium transition flex items-center justify-center gap-1.5"
              >
                <Plus size={12} />
                + Create main.cpp
              </button>
              {onOpenLocalFolder && (
                <button
                  onClick={onOpenLocalFolder}
                  className="w-full py-1.5 px-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-[#94a3b8] hover:text-white border border-white/[0.08] text-[11px] transition flex items-center justify-center gap-1.5"
                >
                  <FolderOpen size={12} />
                  Open Local Folder
                </button>
              )}
            </div>
          </div>
        ) : (
          files.map((file) => {
            const isActive = file.id === activeFileId;
            const isRenaming = renamingId === file.id;

            return (
              <div
                key={file.id}
                onClick={() => onSelectFile(file)}
                className={`group flex items-center justify-between px-3.5 py-2 cursor-pointer text-xs transition ${
                  isActive
                    ? 'bg-cyan-500/15 text-cyan-200 font-semibold border-l-2 border-cyan-400 shadow-sm'
                    : 'text-[#cbd5e1] hover:bg-white/[0.04]'
                }`}
              >
                <div className="flex items-center gap-2 overflow-hidden flex-1 min-w-0">
                  <FileCode size={13} className={isActive ? 'text-cyan-400' : 'text-[#64748b] flex-shrink-0'} />
                  {isRenaming ? (
                    <input
                      type="text"
                      autoFocus
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => handleRenameSubmit(file.name)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRenameSubmit(file.name);
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                      className="bg-[#050811] border border-cyan-400 text-xs px-1.5 py-0.5 rounded text-white w-full focus:outline-none font-mono"
                    />
                  ) : (
                    <span className="truncate font-mono text-[12px]">{file.name}</span>
                  )}
                  {file.isDirty && (
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 flex-shrink-0 animate-pulse" title="Unsaved changes" />
                  )}
                </div>

                {!isRenaming && (
                  <div className="hidden group-hover:flex items-center gap-1 ml-1 flex-shrink-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenamingId(file.id);
                        setRenameValue(file.name);
                      }}
                      className="p-1 hover:text-cyan-400 text-[#64748b] rounded"
                      title="Rename"
                    >
                      <Edit2 size={11} />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (confirm(`Delete ${file.name}?`)) {
                          onDeleteFile(file.name);
                        }
                      }}
                      className="p-1 hover:text-red-400 text-[#64748b] rounded"
                      title="Delete"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Footer Quick Controls */}
      <div className="p-2 border-t border-white/[0.08] bg-black/20 space-y-1">
        <button
          onClick={onOpenBridgeModal}
          className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-white/[0.04] text-[11px] text-[#94a3b8] hover:text-white transition flex items-center justify-between group"
        >
          <span className="flex items-center gap-1.5">
            <Radio size={12} className={bridgeConnected ? 'text-emerald-400' : 'text-cyan-400'} />
            {bridgeConnected ? 'Local Bridge Paired' : 'Pair Local PC'}
          </span>
          {bridgeConnected && <CheckCircle2 size={11} className="text-emerald-400" />}
        </button>
      </div>
    </div>
  );
};