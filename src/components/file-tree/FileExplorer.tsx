import React, { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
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
  Copy,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '../common/DesktopContextMenu';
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
  onSaveFile?: () => void;
  onSaveFileAs?: () => void;
  onSaveFolderToDisk?: () => void;
  onExportZip?: () => void;
  onOpenFiles?: () => void;
  onOpenLocalFolder?: () => void;
  onFilesLoaded?: (files: ProjectFile[], targetActiveId?: string) => void;
  onOpenBridgeModal?: () => void;
  onClearWorkspace?: () => void;
  storageMode?: 'cloud' | 'local_fs' | 'bridge';
  bridgeConnected?: boolean;
  isAdmin?: boolean;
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
  onSaveFile,
  onSaveFileAs,
  onSaveFolderToDisk,
  onExportZip,
  onOpenFiles,
  onOpenLocalFolder,
  onFilesLoaded,
  onOpenBridgeModal,
  onClearWorkspace,
  storageMode = 'cloud',
  bridgeConnected = false,
  isAdmin = false,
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

  const isMobileDevice =
    typeof window !== 'undefined' &&
    (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
      window.innerWidth < 768);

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
      className="relative flex flex-col h-full w-full min-w-0 shrink-0 bg-ide-surface/90 backdrop-blur-xl border-r border-ide-border select-none text-xs font-sans text-ide-text overflow-hidden"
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
        <div className="absolute inset-2 z-50 rounded-2xl border border-dashed border-cyan-500/40 bg-[#090d16]/95 backdrop-blur-md flex flex-col items-center justify-center gap-2.5 text-cyan-200 pointer-events-none shadow-xl animate-in fade-in zoom-in-95 duration-150">
          <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shadow-sm animate-bounce">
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

      {/* Header: Clean Zed/Linear Style with 3 Icon Buttons Only */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-ide-border bg-ide-header/60 select-none">
        <span className="font-semibold text-[11px] tracking-wider uppercase text-ide-muted">
          Files
        </span>

        <div className="flex items-center gap-0.5">
          {/* 1. New File (+) */}
          <button
            onClick={() => {
              if (onOpenNewFileModal) {
                onOpenNewFileModal();
              } else {
                setIsCreating(true);
              }
            }}
            className="p-1.5 hover:bg-ide-hover rounded-md text-ide-muted hover:text-ide-text transition-colors min-w-[32px] min-h-[32px] flex items-center justify-center"
            title="New File (Ctrl+N)"
            aria-label="New File"
          >
            <Plus size={14} />
          </button>

          {/* 2. Open File/Folder (📂) */}
          <button
            onClick={handleOpenFileClick}
            className="p-1.5 hover:bg-ide-hover rounded-md text-ide-muted hover:text-ide-text transition-colors min-w-[32px] min-h-[32px] flex items-center justify-center"
            title="Open File or Folder (Ctrl+O)"
            aria-label="Open File or Folder"
          >
            <FolderOpen size={14} />
          </button>

          {/* 3. Save Code Folder to Computer (💾) */}
          <button
            onClick={() => {
              if (onSaveFolderToDisk) onSaveFolderToDisk();
              else onExport();
            }}
            className="p-1.5 hover:bg-ide-hover rounded-md text-emerald-400 hover:text-emerald-300 transition-colors min-w-[32px] min-h-[32px] flex items-center justify-center"
            title="Save Code Folder to Computer (Pick Folder on PC)"
            aria-label="Save Code Folder"
          >
            <FolderDown size={14} />
          </button>

          {/* 4. Collapse Sidebar («) */}
          {(onMinimize || onClose) && (
            <button
              onClick={onMinimize || onClose}
              className="p-1.5 hover:bg-ide-hover rounded-md text-ide-muted hover:text-ide-text transition-colors min-w-[32px] min-h-[32px] flex items-center justify-center"
              title="Collapse Sidebar (Ctrl+B)"
              aria-label="Collapse Sidebar"
            >
              <PanelLeftClose size={14} />
            </button>
          )}
        </div>
      </div>

      {/* New File Input Form */}
      {isCreating && (
        <form onSubmit={handleCreateSubmit} className="p-2 border-b border-ide-border bg-ide-surface/60">
          <input
            type="text"
            autoFocus={!isMobileDevice}
            placeholder="filename.cpp"
            value={newFileName}
            onChange={(e) => setNewFileName(e.target.value)}
            onBlur={() => setIsCreating(false)}
            className="w-full bg-ide-bg border border-cyan-500/50 text-ide-text px-2.5 py-1.5 rounded-md text-xs focus:outline-none font-mono focus:ring-1 focus:ring-cyan-400"
          />
        </form>
      )}

      {/* Files List */}
      <div className="flex-1 overflow-y-auto py-2">
        <div className="px-3.5 py-1 text-[10px] font-semibold text-ide-muted uppercase tracking-wider flex items-center justify-between">
          <span>Source Files ({files.length})</span>
          {files.length > 0 && <span className="text-[9px] font-mono text-ide-muted/70">UTF-8</span>}
        </div>

        {files.length === 0 ? (
          <div className="px-4 py-8 text-center text-ide-muted space-y-2">
            <p className="text-xs">No open files</p>
            <button
              onClick={() => {
                if (onOpenNewFileModal) {
                  onOpenNewFileModal();
                } else {
                  onCreateFile('main.cpp');
                }
              }}
              className="text-xs text-cyan-500 hover:text-cyan-400 font-medium hover:underline transition-colors"
            >
              + New File
            </button>
          </div>
        ) : (
          files.map((file) => {
            const isActive = file.id === activeFileId;
            const isRenaming = renamingId === file.id;

            return (
              <ContextMenu key={file.id}>
                <ContextMenuTrigger asChild>
                  <div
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
                          autoFocus={!isMobileDevice}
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
                      <div className={`${isActive ? 'flex' : 'hidden group-hover:flex'} items-center gap-1 ml-1 flex-shrink-0`}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingId(file.id);
                            setRenameValue(file.name);
                          }}
                          className="p-1 hover:text-cyan-400 text-[#64748b] rounded hover:bg-white/[0.06] transition"
                          title="Rename"
                          aria-label={`Rename ${file.name}`}
                        >
                          <Edit2 size={11} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFileToDelete(file);
                          }}
                          className="p-1 hover:text-red-400 text-[#64748b] rounded hover:bg-red-500/10 transition"
                          title="Delete File"
                          aria-label={`Delete ${file.name}`}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    )}
                  </div>
                </ContextMenuTrigger>

                <ContextMenuContent>
                  <ContextMenuItem
                    onClick={() => {
                      if (onOpenNewFileModal) onOpenNewFileModal();
                      else setIsCreating(true);
                    }}
                    shortcut="Ctrl+N"
                  >
                    <Plus size={13} className="text-cyan-400" />
                    <span>New File</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => {
                      setRenamingId(file.id);
                      setRenameValue(file.name);
                    }}
                    shortcut="Enter"
                  >
                    <Edit2 size={13} className="text-ide-muted" />
                    <span>Rename</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => {
                      const parts = file.name.split('.');
                      const ext = parts.length > 1 ? `.${parts.pop()}` : '';
                      const base = parts.join('.');
                      const newName = `${base}_copy${ext}`;
                      onCreateFile(newName);
                      toast.success(`Duplicated file to ${newName}`);
                    }}
                    shortcut="Ctrl+D"
                  >
                    <Copy size={13} className="text-ide-muted" />
                    <span>Duplicate File</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => {
                      if (onSaveFile) onSaveFile();
                      else onExport();
                    }}
                    shortcut="Ctrl+S"
                  >
                    <Download size={13} className="text-cyan-400" />
                    <span>Save File to PC</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => {
                      if (onSaveFileAs) onSaveFileAs();
                      else onExport();
                    }}
                  >
                    <Download size={13} className="text-purple-400" />
                    <span>Save File As...</span>
                  </ContextMenuItem>
                  {onSaveFolderToDisk && (
                    <ContextMenuItem
                      onClick={() => onSaveFolderToDisk()}
                    >
                      <FolderDown size={13} className="text-emerald-400" />
                      <span>Save Code Folder to PC...</span>
                    </ContextMenuItem>
                  )}
                  {onExportZip && (
                    <ContextMenuItem
                      onClick={() => onExportZip()}
                    >
                      <Download size={13} className="text-amber-400" />
                      <span>Download Folder as ZIP</span>
                    </ContextMenuItem>
                  )}
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    onClick={() => setFileToDelete(file)}
                    shortcut="Del"
                    className="text-red-400 focus:text-red-300 focus:bg-red-500/15"
                  >
                    <Trash2 size={13} className="text-red-400" />
                    <span>Delete File</span>
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            );
          })
        )}
      </div>

      {/* Footer Quick Controls */}
      <div className="p-2 border-t border-ide-border bg-ide-header/40 space-y-1">
        <button
          onClick={() => {
            if (onSaveFolderToDisk) onSaveFolderToDisk();
            else onExport();
          }}
          className="w-full text-left px-2.5 py-1.5 rounded-md bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] text-emerald-300 transition-colors flex items-center justify-between group border border-emerald-500/20"
          title="Save all workspace code files to a folder on your computer"
        >
          <span className="flex items-center gap-1.5 font-medium">
            <FolderDown size={12} className="text-emerald-400" />
            <span>Save Folder to PC</span>
          </span>
          <span className="text-[10px] text-emerald-400/80 font-mono">??</span>
        </button>

        {isAdmin && (
          <button
            onClick={onOpenBridgeModal}
            className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-ide-hover text-[11px] text-ide-muted hover:text-ide-text transition-colors flex items-center justify-between group"
          >
            <span className="flex items-center gap-1.5">
              <Radio size={12} className={bridgeConnected ? 'text-emerald-400' : 'text-cyan-400'} />
              <span>{bridgeConnected ? 'Local Bridge Paired' : 'Pair Local PC'}</span>
            </span>
            {bridgeConnected && <CheckCircle2 size={11} className="text-emerald-400" />}
          </button>
        )}
      </div>

      {/* Dedicated Liquid Glass Delete Confirmation Modal */}
      {fileToDelete && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-150 select-none"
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
            className="relative max-w-sm w-full liquid-glass rounded-3xl p-6 border border-red-500/30 shadow-2xl backdrop-blur-2xl text-ide-text animate-in zoom-in-95 duration-150 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top ambient glow */}
            <div className="absolute top-0 right-1/4 w-32 h-32 bg-red-500/10 rounded-full blur-3xl pointer-events-none" />

            {/* Header with icon and title */}
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400 shrink-0 shadow-sm">
                <Trash2 size={20} className="text-red-400" />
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
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition shadow-sm border border-red-500/30 active:scale-95 cursor-pointer"
              >
                <Trash2 size={13} />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Clear Workspace Confirmation Modal */}
      {showClearModal && onClearWorkspace && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-workspace-title"
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200"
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
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition shadow-sm border border-red-500/30 active:scale-95 cursor-pointer"
              >
                <Trash2 size={13} />
                <span>Reset All Files</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
