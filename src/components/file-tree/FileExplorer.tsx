import React, { useState, useRef } from 'react';
import {
  FileCode,
  FilePlus,
  FileUp,
  Trash2,
  Edit2,
  Download,
  Folder,
  FolderOpen,
  FolderDown,
  Radio,
  HardDrive,
  Cloud,
  Plus,
  CheckCircle2,
  X,
  PanelLeftClose,
} from 'lucide-react';
import { ProjectFile } from '../../types';
import {
  openFilesWithUniversalPicker,
  openFolderWithUniversalPicker,
  parseDropEvent,
  SUPPORTED_EXTENSIONS,
} from '../../utils/fileSystem';

interface FileExplorerProps {
  files: ProjectFile[];
  activeFileId: string;
  onSelectFile: (file: ProjectFile) => void;
  onCreateFile: (fileName: string) => void;
  onOpenNewFileModal?: () => void;
  onDeleteFile: (fileName: string) => void;
  onRenameFile: (oldName: string, newName: string) => void;
  onExport: () => void;
  onOpenFiles?: () => void;
  onOpenLocalFolder?: () => void;
  onFilesLoaded?: (files: ProjectFile[], targetActiveId?: string) => void;
  onOpenBridgeModal?: () => void;
  onClearWorkspace?: () => void;
  storageMode?: 'cloud' | 'local_fs' | 'bridge';
  bridgeConnected?: boolean;
  onClose?: () => void;
  onMinimize?: () => void;
}

export const FileExplorer: React.FC<FileExplorerProps> = ({
  files,
  activeFileId,
  onSelectFile,
  onCreateFile,
  onOpenNewFileModal,
  onDeleteFile,
  onRenameFile,
  onExport,
  onOpenFiles,
  onOpenLocalFolder,
  onFilesLoaded,
  onOpenBridgeModal,
  onClearWorkspace,
  storageMode = 'cloud',
  bridgeConnected = false,
  onClose,
  onMinimize,
}) => {
  const [isCreating, setIsCreating] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [fileToDelete, setFileToDelete] = useState<ProjectFile | null>(null);
  const [showClearModal, setShowClearModal] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFileName.trim();
    if (!trimmed) return;
    const name = trimmed.includes('.') ? trimmed : `${trimmed}.cpp`;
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

  // Universal 3-tier Open File(s)
  const handleOpenFileClick = async () => {
    if (onOpenFiles) {
      onOpenFiles();
      return;
    }
    const loaded = await openFilesWithUniversalPicker(fileInputRef.current);
    if (loaded.length > 0 && onFilesLoaded) {
      onFilesLoaded(loaded);
    }
  };

  // Universal 3-tier Open Folder
  const handleOpenFolderClick = async () => {
    if (onOpenLocalFolder) {
      onOpenLocalFolder();
      return;
    }
    const loaded = await openFolderWithUniversalPicker(folderInputRef.current);
    if (loaded.length > 0 && onFilesLoaded) {
      onFilesLoaded(loaded);
    }
  };

  // Drag and Drop OS Files/Folders handlers
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      setIsDraggingOver(false);
      dragCounterRef.current = 0;
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingOver) {
      setIsDraggingOver(true);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    dragCounterRef.current = 0;

    const droppedFiles = await parseDropEvent(e.dataTransfer);
    if (droppedFiles.length > 0 && onFilesLoaded) {
      onFilesLoaded(droppedFiles);
    }
  };

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      className="relative flex flex-col h-full bg-ide-surface/90 backdrop-blur-xl border-r border-ide-border select-none text-xs font-sans text-ide-text"
    >
      {/* Hidden Universal Fallback Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={SUPPORTED_EXTENSIONS.join(',')}
        className="hidden"
        onChange={async (e) => {
          if (e.target.files && e.target.files.length > 0 && onFilesLoaded) {
            const filesList = Array.from(e.target.files);
            const loaded: ProjectFile[] = [];
            for (const f of filesList) {
              const text = await f.text();
              loaded.push({
                id: f.name,
                name: f.name,
                content: text,
                isDirty: false,
                source: 'local_fs',
              });
            }
            if (loaded.length > 0) {
              onFilesLoaded(loaded);
            }
          }
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        {...({ webkitdirectory: '', directory: '' } as any)}
        multiple
        className="hidden"
        onChange={async (e) => {
          if (e.target.files && e.target.files.length > 0 && onFilesLoaded) {
            const filesList = Array.from(e.target.files);
            const loaded: ProjectFile[] = [];
            for (const f of filesList) {
              const rel = f.webkitRelativePath || f.name;
              const parts = rel.replace(/\\/g, '/').split('/');
              // Skip .git, node_modules, etc.
              if (parts.some((p) => p === '.git' || p === 'node_modules' || p === 'build' || p === 'dist')) {
                continue;
              }
              const cleanName = parts.length > 1 ? parts.slice(1).join('/') : parts[0];
              const text = await f.text();
              loaded.push({
                id: cleanName,
                name: cleanName,
                content: text,
                isDirty: false,
                source: 'local_fs',
              });
            }
            if (loaded.length > 0) {
              onFilesLoaded(loaded);
            }
          }
          e.target.value = '';
        }}
      />

      {/* Drag & Drop Glowing Glass Overlay */}
      {isDraggingOver && (
        <div className="absolute inset-2 z-50 rounded-2xl border-2 border-dashed border-cyan-400 bg-[#090d16]/95 backdrop-blur-md flex flex-col items-center justify-center gap-2.5 text-cyan-200 pointer-events-none shadow-[0_0_40px_rgba(6,182,212,0.4)] animate-in fade-in zoom-in-95 duration-150">
          <div className="w-12 h-12 rounded-2xl bg-cyan-500/20 border border-cyan-400/50 flex items-center justify-center text-cyan-300 shadow-[0_0_15px_rgba(6,182,212,0.4)] animate-bounce">
            <FolderDown size={24} />
          </div>
          <div className="text-center px-4">
            <span className="text-xs font-bold text-white block">Drop C/C++ Files or Folder</span>
            <span className="text-[10px] text-cyan-300/80 font-mono mt-0.5 block">
              Opens instantly into workspace
            </span>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-ide-border bg-ide-header/50">
        <div className="flex items-center gap-1.5 overflow-hidden">
          <Folder size={14} className="text-cyan-500 dark:text-cyan-400 flex-shrink-0" />
          <span className="font-bold text-[11px] tracking-wider uppercase text-ide-muted truncate">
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
            onClick={() => {
              if (onOpenNewFileModal) {
                onOpenNewFileModal();
              } else {
                setIsCreating(true);
              }
            }}
            className="p-1.5 hover:bg-white/[0.08] rounded-lg text-[#94a3b8] hover:text-white transition"
            title="Create New File (Select Format)"
          >
            <FilePlus size={13} />
          </button>

          {/* Open File(s) (Universal Native/Fallback) */}
          <button
            onClick={handleOpenFileClick}
            className="p-1.5 hover:bg-white/[0.08] rounded-lg text-[#94a3b8] hover:text-cyan-300 transition"
            title="Open File(s) (Universal Native/Fallback)"
          >
            <FileUp size={13} />
          </button>

          {/* Open Local Folder (Universal Native/Fallback) */}
          <button
            onClick={handleOpenFolderClick}
            className="p-1.5 hover:bg-white/[0.08] rounded-lg text-[#94a3b8] hover:text-cyan-300 transition"
            title="Open Local Folder (Universal Native/Fallback)"
          >
            <FolderOpen size={13} />
          </button>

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

          {/* Clear Workspace (Clean Slate) */}
          {onClearWorkspace && files.length > 0 && (
            <button
              onClick={() => setShowClearModal(true)}
              className="p-1.5 hover:bg-red-500/10 rounded-lg text-[#94a3b8] hover:text-red-400 transition"
              title="Clear Workspace (Reset to Clean Slate)"
            >
              <Trash2 size={13} />
            </button>
          )}

          {/* Minimize / Collapse Sidebar */}
          {(onMinimize || onClose) && (
            <button
              onClick={onMinimize || onClose}
              className="p-1.5 hover:bg-white/[0.08] rounded-lg text-cyan-400 hover:text-white transition ml-0.5"
              title="Collapse File Explorer (Ctrl+B / 100% width)"
              aria-label="Collapse File Explorer"
            >
              <PanelLeftClose size={13} />
            </button>
          )}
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
          {files.length > 0 && <span className="text-[9px] font-mono text-[#475569]">UTF-8</span>}
        </div>

        {files.length === 0 ? (
          <div className="px-4 py-8 text-center text-[#64748b] space-y-3">
            <p className="text-xs">No files in workspace.</p>
            <div className="space-y-1.5">
              <button
                onClick={() => {
                  if (onOpenNewFileModal) {
                    onOpenNewFileModal();
                  } else {
                    onCreateFile('main.cpp');
                  }
                }}
                className="w-full py-1.5 px-2.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-[11px] font-medium transition flex items-center justify-center gap-1.5"
              >
                <Plus size={12} />
                + Create New File...
              </button>
              <button
                onClick={handleOpenFileClick}
                className="w-full py-1.5 px-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-[#94a3b8] hover:text-white border border-white/[0.08] text-[11px] transition flex items-center justify-center gap-1.5"
              >
                <FileUp size={12} />
                Open File(s)
              </button>
              <button
                onClick={handleOpenFolderClick}
                className="w-full py-1.5 px-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-[#94a3b8] hover:text-white border border-white/[0.08] text-[11px] transition flex items-center justify-center gap-1.5"
              >
                <FolderOpen size={12} />
                Open Local Folder
              </button>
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
                  <FileCode
                    size={13}
                    className={isActive ? 'text-cyan-400' : 'text-[#64748b] flex-shrink-0'}
                  />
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
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-amber-400 flex-shrink-0 animate-pulse"
                      title="Unsaved changes"
                    />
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
                        setFileToDelete(file);
                      }}
                      className="p-1 hover:text-red-400 text-[#64748b] rounded"
                      title="Delete File"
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

      {/* Dedicated Liquid Glass Delete Confirmation Modal */}
      {fileToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-150 select-none"
          onClick={() => setFileToDelete(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setFileToDelete(null);
            if (e.key === 'Enter') {
              onDeleteFile(fileToDelete.name);
              setFileToDelete(null);
            }
          }}
          tabIndex={-1}
        >
          <div
            className="relative max-w-sm w-full liquid-glass rounded-3xl p-6 border border-red-500/30 shadow-[0_25px_60px_rgba(0,0,0,0.8),0_0_30px_rgba(239,68,68,0.2)] backdrop-blur-2xl text-ide-text animate-in zoom-in-95 duration-150 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top ambient glow */}
            <div className="absolute top-0 right-1/4 w-32 h-32 bg-red-500/15 rounded-full blur-3xl pointer-events-none" />

            {/* Header with icon and title */}
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-red-500/20 to-rose-600/10 border border-red-500/40 flex items-center justify-center text-red-400 shrink-0 shadow-[0_0_15px_rgba(239,68,68,0.3)]">
                <Trash2 size={20} className="text-red-400 animate-pulse" />
              </div>
              <div className="space-y-1 min-w-0">
                <h3 className="text-sm font-bold text-ide-text tracking-tight flex items-center gap-2">
                  Delete File
                  <span className="text-[9px] uppercase font-mono px-1.5 py-0.2 rounded-full bg-red-500/20 text-red-300 border border-red-500/30">
                    Irreversible
                  </span>
                </h3>
                <p className="text-xs text-ide-muted leading-relaxed">
                  Are you sure you want to delete{' '}
                  <span className="font-mono text-cyan-600 dark:text-cyan-300 font-semibold bg-ide-surface px-1.5 py-0.5 rounded border border-ide-border">
                    {fileToDelete.name}
                  </span>
                  ? This action cannot be undone.
                </p>
              </div>
            </div>

            {/* Action Buttons: Dedicated Cancel and Delete */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-ide-border/60">
              <button
                type="button"
                onClick={() => setFileToDelete(null)}
                className="px-4 py-2 rounded-xl border border-ide-border bg-ide-surface/80 hover:bg-ide-hover text-ide-muted hover:text-ide-text text-xs font-semibold transition active:scale-95 shadow-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteFile(fileToDelete.name);
                  setFileToDelete(null);
                }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-500 hover:from-red-500 hover:to-rose-500 text-white text-xs font-semibold transition shadow-lg shadow-red-950/50 border border-red-400/40 active:scale-95 cursor-pointer"
              >
                <Trash2 size={13} />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear Workspace Confirmation Modal */}
      {showClearModal && onClearWorkspace && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-workspace-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => setShowClearModal(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowClearModal(false);
          }}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-ide-surface/95 border border-red-500/40 p-5 shadow-2xl space-y-4 backdrop-blur-xl animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 rounded-xl bg-red-500/15 border border-red-500/30 flex-shrink-0">
                <Trash2 size={20} className="text-red-400 animate-pulse" />
              </div>
              <div className="space-y-1">
                <h3 id="clear-workspace-title" className="text-sm font-semibold text-white">
                  Reset Workspace?
                </h3>
                <p className="text-xs text-ide-muted leading-relaxed">
                  Are you sure you want to remove all files from the workspace? You will be returned to the Clean Slate welcome screen.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-ide-border/60">
              <button
                type="button"
                onClick={() => setShowClearModal(false)}
                className="px-4 py-2 rounded-xl border border-ide-border bg-ide-surface/80 hover:bg-ide-hover text-ide-muted hover:text-ide-text text-xs font-semibold transition active:scale-95 shadow-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearWorkspace();
                  setShowClearModal(false);
                }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-500 hover:from-red-500 hover:to-rose-500 text-white text-xs font-semibold transition shadow-lg shadow-red-950/50 border border-red-400/40 active:scale-95 cursor-pointer"
              >
                <Trash2 size={13} />
                <span>Reset All Files</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
