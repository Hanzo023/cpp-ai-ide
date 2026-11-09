import { describe, it, expect, beforeEach } from 'vitest';
import {
  isSupportedTextFile,
  isIgnoredPath,
  sanitizeRelativePath,
  readFileAsProjectFile,
  saveDirectToDisk,
  saveWorkspaceCache,
  loadWorkspaceCache,
  saveCodeFolderUniversal,
  downloadFolderAsZip,
  WORKSPACE_CACHE_KEY,
  SUPPORTED_EXTENSIONS,
} from '../src/utils/fileSystem';
import {
  getBubbleSoundEnabled,
  setBubbleSoundEnabled,
  BUBBLE_SFX_STORAGE_KEY,
} from '../src/components/navbar/LiquidNavbar';
import { ProjectFile } from '../src/types';

describe('Universal 3-Tier File & Folder System Utility', () => {
  beforeEach(() => {
    // In-memory localStorage mock for headless Vitest
    if (typeof globalThis.localStorage === 'undefined' || !globalThis.localStorage.getItem) {
      const store = new Map<string, string>();
      globalThis.localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        get length() {
          return store.size;
        },
      } as Storage;
    } else {
      globalThis.localStorage.clear();
    }
  });

  it('validates supported text, C/C++ source, and header extensions', () => {
    expect(isSupportedTextFile('main.cpp')).toBe(true);
    expect(isSupportedTextFile('helper.h')).toBe(true);
    expect(isSupportedTextFile('types.hpp')).toBe(true);
    expect(isSupportedTextFile('parser.cxx')).toBe(true);
    expect(isSupportedTextFile('lexer.cc')).toBe(true);
    expect(isSupportedTextFile('test_input.in')).toBe(true);
    expect(isSupportedTextFile('expected.out')).toBe(true);
    expect(isSupportedTextFile('README.md')).toBe(true);
    expect(isSupportedTextFile('config.json')).toBe(true);

    // Reject binaries and unsupported media
    expect(isSupportedTextFile('program.exe')).toBe(false);
    expect(isSupportedTextFile('object.obj')).toBe(false);
    expect(isSupportedTextFile('compiled.o')).toBe(false);
    expect(isSupportedTextFile('library.dll')).toBe(false);
    expect(isSupportedTextFile('image.png')).toBe(false);
    expect(isSupportedTextFile('archive.zip')).toBe(false);
    expect(isSupportedTextFile('')).toBe(false);
  });

  it('detects ignored build artifacts, VCS, and package directories', () => {
    expect(isIgnoredPath('.git/HEAD')).toBe(true);
    expect(isIgnoredPath('my-app/.git/config')).toBe(true);
    expect(isIgnoredPath('node_modules/react/index.js')).toBe(true);
    expect(isIgnoredPath('build/debug/main.o')).toBe(true);
    expect(isIgnoredPath('dist/bundle.js')).toBe(true);
    expect(isIgnoredPath('.vscode/settings.json')).toBe(true);

    expect(isIgnoredPath('src/main.cpp')).toBe(false);
    expect(isIgnoredPath('include/utils.hpp')).toBe(false);
    expect(isIgnoredPath('tests/unit.cpp')).toBe(false);
  });

  it('sanitizes relative directory prefixes for clean IDE hierarchy', () => {
    expect(sanitizeRelativePath('project-root/src/main.cpp')).toBe('src/main.cpp');
    expect(sanitizeRelativePath('project-root/main.cpp')).toBe('main.cpp');
    expect(sanitizeRelativePath('single_file.cpp')).toBe('single_file.cpp');
    expect(sanitizeRelativePath('project-root\\nested\\helper.h')).toBe('nested/helper.h');
  });

  it('reads a File instance into a structured ProjectFile record', async () => {
    const mockBlob = new Blob(['#include <iostream>\nint main() { return 0; }'], {
      type: 'text/plain',
    });
    const mockFile = new File([mockBlob], 'main.cpp', { type: 'text/plain' });

    const projectFile = await readFileAsProjectFile(mockFile, 'main.cpp');
    expect(projectFile.id).toBe('main.cpp');
    expect(projectFile.name).toBe('main.cpp');
    expect(projectFile.content).toContain('#include <iostream>');
    expect(projectFile.source).toBe('local_fs');
    expect(projectFile.isDirty).toBe(false);
  });

  it('writes directly to disk when native FileSystemFileHandle is available', async () => {
    let writtenData = '';
    let closed = false;

    const mockHandle = {
      kind: 'file',
      name: 'main.cpp',
      createWritable: async () => ({
        write: async (data: string) => {
          writtenData = data;
        },
        close: async () => {
          closed = true;
        },
      }),
    };

    const success = await saveDirectToDisk(mockHandle, 'int main() { return 42; }');
    expect(success).toBe(true);
    expect(writtenData).toBe('int main() { return 42; }');
    expect(closed).toBe(true);

    // Fails gracefully if handle is invalid
    const invalidSuccess = await saveDirectToDisk(null, 'foo');
    expect(invalidSuccess).toBe(false);
  });

  it('caches and restores workspace files to localStorage without leaking circular DOM handles', () => {
    const files: ProjectFile[] = [
      {
        id: 'main.cpp',
        name: 'main.cpp',
        content: 'int main() {}',
        isDirty: false,
        source: 'local_fs',
        fileHandle: { some: 'dom_handle_object' },
      },
      {
        id: 'helper.h',
        name: 'helper.h',
        content: 'void help();',
        isDirty: true,
        source: 'local_fs',
      },
    ];

    saveWorkspaceCache(files);

    const raw = localStorage.getItem(WORKSPACE_CACHE_KEY);
    expect(raw).toBeTruthy();
    expect(raw).not.toContain('dom_handle_object'); // stripped non-serializable handle

    const restored = loadWorkspaceCache();
    expect(restored).toHaveLength(2);
    expect(restored![0].name).toBe('main.cpp');
    expect(restored![1].name).toBe('helper.h');
    expect(restored![0].fileHandle).toBeUndefined();

    // Saving empty files clears cache
    saveWorkspaceCache([]);
    expect(loadWorkspaceCache()).toBeNull();
  });

  it('manages persistent bubble sound effect preference via localStorage', () => {
    // Defaults to false when unset (whisper-quiet by default)
    expect(getBubbleSoundEnabled()).toBe(false);

    // Enable sound
    setBubbleSoundEnabled(true);
    expect(getBubbleSoundEnabled()).toBe(true);
    expect(localStorage.getItem(BUBBLE_SFX_STORAGE_KEY)).toBe('true');

    // Disable sound
    setBubbleSoundEnabled(false);
    expect(getBubbleSoundEnabled()).toBe(false);
    expect(localStorage.getItem(BUBBLE_SFX_STORAGE_KEY)).toBe('false');
  });

  it('handles saveCodeFolderUniversal with empty file list gracefully', async () => {
    const result = await saveCodeFolderUniversal([]);
    expect(result).toBeNull();
  });
});
