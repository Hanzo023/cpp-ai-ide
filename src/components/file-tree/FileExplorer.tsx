import React, { useState } from 'react';
import {
  FileCode,
  FilePlus,
  Trash2,
  Edit2,
  Download,
  Folder,
  ChevronDown,
  ChevronRight,
  BookOpen,
  Sparkles,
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
  onLoadSample: (name: string, content: string) => void;
}

export const FileExplorer: React.FC<FileExplorerProps> = ({
  files,
  activeFileId,
  onSelectFile,
  onCreateFile,
  onDeleteFile,
  onRenameFile,
  onExport,
  onLoadSample,
}) => {
  const [isCreating, setIsCreating] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [showSamples, setShowSamples] = useState(true);

  const samples = [
    {
      name: 'main.cpp',
      label: '1. Hello World & I/O',
      content: `#include <iostream>
using namespace std;

int main() {
    cout << "Hello, World from C++ AI Studio!" << endl;
    
    int a = 10;
    int b = 20;
    cout << "Sum: " << (a + b) << endl;
    
    return 0;
}
`,
    },
    {
      name: 'memory_leak_demo.cpp',
      label: '2. Memory Leak Spotter',
      content: `#include <iostream>
using namespace std;

int main() {
    cout << "Allocating dynamic array..." << endl;
    
    // Trap: dynamic array allocated with 'new' but missing 'delete[]'
    int* data = new int[5];
    for (int i = 0; i < 5; i++) {
        data[i] = i * 10;
    }
    
    cout << "data[0] = " << data[0] << endl;
    
    // The AI Doctor will immediately spot this missing delete[] before return!
    return 0;
}
`,
    },
    {
      name: 'pointer_bugs.cpp',
      label: '3. Buffer Overflow & Pointers',
      content: `#include <iostream>
using namespace std;

int main() {
    int arr[5];
    arr[0] = 100;
    arr[1] = 200;
    
    // Out of bounds bug: array size is 5, index 8 is invalid!
    arr[8] = 999;
    
    int* ptr = &arr[0];
    cout << "Pointer dereference: " << *ptr << endl;
    
    return 0;
}
`,
    },
    {
      name: 'binary_search.cpp',
      label: '4. Binary Search Algorithm',
      content: `#include <iostream>
using namespace std;

int search(int arr[], int size, int target) {
    int left = 0;
    int right = size - 1;
    while (left <= right) {
        int mid = left + (right - left) / 2;
        if (arr[mid] == target) return mid;
        if (arr[mid] < target) left = mid + 1;
        else right = mid - 1;
    }
    return -1;
}

int main() {
    int nums[6];
    nums[0] = 2; nums[1] = 5; nums[2] = 8;
    nums[3] = 12; nums[4] = 16; nums[5] = 23;
    
    int found = search(nums, 6, 12);
    cout << "Element 12 at index: " << found << endl;
    return 0;
}
`,
    },
    {
      name: 'structs_and_classes.cpp',
      label: '5. Structs & Classes',
      content: `#include <iostream>
using namespace std;

struct Player {
    int id;
    int score;
    int level;
};

int main() {
    Player p1;
    p1.id = 101;
    p1.score = 550;
    p1.level = 4;
    
    cout << "Player ID: " << p1.id << ", Level: " << p1.level << ", Score: " << p1.score << endl;
    return 0;
}
`,
    },
  ];

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFileName.trim()) return;
    const name = newFileName.endsWith('.cpp') || newFileName.endsWith('.h')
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
    <div className="flex flex-col h-full bg-[#0d131f] border-r border-white/[0.07] select-none text-xs font-sans">
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.07] bg-[#111726]/80 backdrop-blur-md">
        <span className="font-bold text-xs tracking-wider uppercase text-[#8b949e] flex items-center gap-1.5">
          <Folder size={14} className="text-ide-accent" />
          Workspace
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setIsCreating(true)}
            className="p-1.5 hover:bg-white/[0.06] rounded-lg text-[#8b949e] hover:text-white transition"
            title="New C++ File"
          >
            <FilePlus size={14} />
          </button>
          <button
            onClick={onExport}
            className="p-1.5 hover:bg-white/[0.06] rounded-lg text-[#8b949e] hover:text-white transition"
            title="Download Active File"
          >
            <Download size={14} />
          </button>
        </div>
      </div>

      {/* New File Input */}
      {isCreating && (
        <form onSubmit={handleCreateSubmit} className="p-2.5 border-b border-white/[0.07] bg-[#111726]">
          <input
            type="text"
            autoFocus
            placeholder="filename.cpp"
            value={newFileName}
            onChange={(e) => setNewFileName(e.target.value)}
            onBlur={() => setIsCreating(false)}
            className="w-full bg-[#090d16] border border-ide-accent text-white px-2.5 py-1.5 rounded-lg text-xs focus:outline-none font-mono"
          />
        </form>
      )}

      {/* Files List */}
      <div className="flex-1 overflow-y-auto py-2">
        <div className="px-3.5 py-1 text-[11px] font-semibold text-[#8b949e] uppercase tracking-wider">
          Source Files ({files.length})
        </div>
        {files.map((file) => {
          const isActive = file.id === activeFileId;
          const isRenaming = renamingId === file.id;

          return (
            <div
              key={file.id}
              onClick={() => onSelectFile(file)}
              className={`group flex items-center justify-between px-3.5 py-2 cursor-pointer text-xs transition ${
                isActive
                  ? 'bg-ide-accent/15 text-ide-accent font-semibold border-l-2 border-ide-accent shadow-sm'
                  : 'text-[#c9d1d9] hover:bg-white/[0.04]'
              }`}
            >
              <div className="flex items-center gap-2 overflow-hidden flex-1">
                <FileCode size={14} className={isActive ? 'text-ide-accent' : 'text-[#8b949e]'} />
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
                    className="bg-[#090d16] border border-ide-accent text-xs px-1.5 py-0.5 rounded text-white w-full focus:outline-none font-mono"
                  />
                ) : (
                  <span className="truncate font-mono">{file.name}</span>
                )}
                {file.isDirty && (
                  <span className="w-1.5 h-1.5 rounded-full bg-ide-warning flex-shrink-0 animate-pulse" title="Unsaved changes" />
                )}
              </div>

              {!isRenaming && (
                <div className="hidden group-hover:flex items-center gap-1">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenamingId(file.id);
                      setRenameValue(file.name);
                    }}
                    className="p-1 hover:text-ide-accent text-[#8b949e]"
                    title="Rename"
                  >
                    <Edit2 size={12} />
                  </button>
                  {files.length > 1 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (confirm(`Delete ${file.name}?`)) {
                          onDeleteFile(file.name);
                        }
                      }}
                      className="p-1 hover:text-red-400 text-[#8b949e]"
                      title="Delete"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Interactive Curated Samples */}
        <div className="mt-4 border-t border-white/[0.07] pt-2.5">
          <button
            onClick={() => setShowSamples(!showSamples)}
            className="flex items-center justify-between w-full px-3.5 py-1.5 text-xs text-[#8b949e] hover:text-white"
          >
            <span className="flex items-center gap-1.5 font-bold text-[11px] uppercase tracking-wider">
              <BookOpen size={13} className="text-ide-warning" />
              Interactive Samples
            </span>
            {showSamples ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>

          {showSamples && (
            <div className="space-y-0.5 mt-1 px-1">
              {samples.map((s) => (
                <button
                  key={s.name}
                  onClick={() => onLoadSample(s.name, s.content)}
                  className="w-full text-left px-3 py-1.5 hover:bg-white/[0.05] rounded-lg text-xs text-[#8b949e] hover:text-white flex items-center justify-between group transition font-medium"
                >
                  <span className="truncate">{s.label}</span>
                  <Sparkles size={11} className="opacity-0 group-hover:opacity-100 text-ide-warning flex-shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
