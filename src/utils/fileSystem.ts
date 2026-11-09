/**
 * Universal 3-Tier File & Folder System Utility
 *
 * Tier 1: Native Chromium File System Access API (showOpenFilePicker, showDirectoryPicker, showSaveFilePicker)
 * Tier 2: Universal Fallback (<input type="file"> / <input webkitdirectory>) for Brave default, Firefox, Safari, Mobile
 * Tier 3: Drag-and-Drop directory & file walking with recursion & filter
 *
 * Zero blocking alerts. Full cross-browser compatibility.
 */

import { ProjectFile } from '../types';
import JSZip from 'jszip';

export const SUPPORTED_EXTENSIONS = [
  '.cpp',
  '.cc',
  '.cxx',
  '.c',
  '.h',
  '.hpp',
  '.rs',
  '.go',
  '.pseudo',
  '.algo',
  '.py',
  '.js',
  '.mjs',
  '.ts',
  '.sql',
  '.r',
  '.sh',
  '.bash',
  '.php',
  '.rb',
  '.java',
  '.cs',
  '.kt',
  '.kts',
  '.swift',
  '.txt',
  '.in',
  '.out',
  '.json',
  '.md',
];

export const IGNORED_DIRECTORY_NAMES = new Set([
  '.git',
  'node_modules',
  '.vscode',
  '.idea',
  'build',
  'dist',
  'out',
  'target',
  'bin',
  'obj',
  '__pycache__',
]);

export const BINARY_EXTENSIONS = new Set([
  '.exe',
  '.obj',
  '.o',
  '.dll',
  '.so',
  '.dylib',
  '.class',
  '.pyc',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.rar',
  '.bin',
  '.iso',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.ico',
  '.bmp',
  '.webp',
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.mp3',
  '.mp4',
  '.wav',
  '.avi',
  '.mov',
]);

export const WORKSPACE_CACHE_KEY = 'cpp_studio_workspace_cache';

/**
 * Checks if a file name or path has a supported source/header/text extension
 */
export function isSupportedTextFile(fileName: string): boolean {
  if (!fileName) return false;
  const lower = fileName.toLowerCase().trim();
  const lastDot = lower.lastIndexOf('.');
  if (lastDot === -1) return false;

  const ext = lower.slice(lastDot);
  if (BINARY_EXTENSIONS.has(ext)) return false;
  return SUPPORTED_EXTENSIONS.some((s) => lower.endsWith(s));
}

/**
 * Checks if any segment of a relative path is an ignored directory (e.g. .git, node_modules)
 */
export function isIgnoredPath(filePath: string): boolean {
  if (!filePath) return false;
  const normalized = filePath.replace(/\\/g, '/');
  const segments = normalized.split('/');
  return segments.some(
    (seg) => IGNORED_DIRECTORY_NAMES.has(seg) || seg.startsWith('.git')
  );
}

/**
 * Strips the top-level folder prefix added by webkitdirectory (e.g. "my-project/src/main.cpp" -> "src/main.cpp")
 */
export function sanitizeRelativePath(rawPath: string): string {
  if (!rawPath) return '';
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter((p) => p && p !== '.' && p !== '..');
  if (parts.length > 1) {
    return parts.slice(1).join('/');
  }
  return parts[0] || '';
}

/**
 * Reads a File instance and constructs a clean ProjectFile record
 */
export async function readFileAsProjectFile(
  file: File,
  relativePath?: string,
  fileHandle?: any
): Promise<ProjectFile> {
  const content = await file.text();
  const name = relativePath ? relativePath.replace(/\\/g, '/') : file.name;
  return {
    id: name,
    name: name,
    content,
    isDirty: false,
    fileHandle,
    source: 'local_fs',
  };
}

/**
 * Universal 3-Tier Open File(s)
 * 1. window.showOpenFilePicker({ multiple: true })
 * 2. Hidden <input type="file" multiple accept="..."> fallback
 */
export async function openFilesWithUniversalPicker(
  hiddenFileInput?: HTMLInputElement | null
): Promise<ProjectFile[]> {
  // Tier 1: Try Native FSA API (Chromium)
  if (typeof window !== 'undefined' && 'showOpenFilePicker' in window) {
    try {
      const handles = await (window as any).showOpenFilePicker({
        multiple: true,
        types: [
          {
            description: 'C/C++ Source & Text Files',
            accept: {
              'text/plain': SUPPORTED_EXTENSIONS,
            },
          },
        ],
      });

      const loadedFiles: ProjectFile[] = [];
      for (const handle of handles) {
        if (handle.kind === 'file') {
          const file = await handle.getFile();
          if (isSupportedTextFile(file.name)) {
            const projectFile = await readFileAsProjectFile(file, file.name, handle);
            loadedFiles.push(projectFile);
          }
        }
      }
      if (loadedFiles.length > 0) {
        return loadedFiles;
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        // User cancelled picker dialog
        return [];
      }
      console.warn('showOpenFilePicker failed, falling back to hidden file input:', err);
    }
  }

  // Tier 2: Hidden <input type="file"> fallback for Brave/Firefox/Safari
  return new Promise<ProjectFile[]>((resolve) => {
    let input = hiddenFileInput;
    let cleanup = false;

    if (!input) {
      input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = SUPPORTED_EXTENSIONS.join(',');
      input.style.display = 'none';
      document.body.appendChild(input);
      cleanup = true;
    }

    const handleChange = async () => {
      const fileList = input?.files;
      const results: ProjectFile[] = [];
      if (fileList) {
        for (let i = 0; i < fileList.length; i++) {
          const f = fileList[i];
          if (isSupportedTextFile(f.name)) {
            const pf = await readFileAsProjectFile(f, f.name);
            results.push(pf);
          }
        }
      }
      if (cleanup && input?.parentNode) {
        input.parentNode.removeChild(input);
      }
      input?.removeEventListener('change', handleChange);
      // Reset input value so re-selecting same files triggers change
      if (input) input.value = '';
      resolve(results);
    };

    input.addEventListener('change', handleChange);
    input.click();
  });
}

/**
 * Universal 3-Tier Open Folder
 * 1. window.showDirectoryPicker()
 * 2. Hidden <input type="file" webkitdirectory directory multiple> fallback
 */
export async function openFolderWithUniversalPicker(
  hiddenFolderInput?: HTMLInputElement | null
): Promise<ProjectFile[]> {
  // Tier 1: Try Native FSA API (Chromium)
  if (typeof window !== 'undefined' && 'showDirectoryPicker' in window) {
    try {
      const dirHandle = await (window as any).showDirectoryPicker();
      const loaded: ProjectFile[] = [];

      async function readDirHandle(handle: any, currentPath = ''): Promise<void> {
        for await (const [name, entry] of handle.entries()) {
          if (isIgnoredPath(name)) continue;
          const entryPath = currentPath ? `${currentPath}/${name}` : name;
          if (entry.kind === 'file') {
            if (isSupportedTextFile(name)) {
              const f = await entry.getFile();
              const pf = await readFileAsProjectFile(f, entryPath, entry);
              loaded.push(pf);
            }
          } else if (entry.kind === 'directory') {
            await readDirHandle(entry, entryPath);
          }
        }
      }

      await readDirHandle(dirHandle, '');
      if (loaded.length > 0) {
        return loaded;
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        return [];
      }
      console.warn('showDirectoryPicker failed, falling back to hidden directory input:', err);
    }
  }

  // Tier 2: Hidden webkitdirectory input fallback
  return new Promise<ProjectFile[]>((resolve) => {
    let input = hiddenFolderInput;
    let cleanup = false;

    if (!input) {
      input = document.createElement('input');
      input.type = 'file';
      input.setAttribute('webkitdirectory', '');
      input.setAttribute('directory', '');
      input.multiple = true;
      input.style.display = 'none';
      document.body.appendChild(input);
      cleanup = true;
    }

    const handleChange = async () => {
      const fileList = input?.files;
      const results: ProjectFile[] = [];
      if (fileList) {
        for (let i = 0; i < fileList.length; i++) {
          const f = fileList[i];
          const rawRelPath = f.webkitRelativePath || f.name;
          if (isIgnoredPath(rawRelPath)) continue;
          if (!isSupportedTextFile(f.name)) continue;

          const relativePath = sanitizeRelativePath(rawRelPath);
          const pf = await readFileAsProjectFile(f, relativePath);
          results.push(pf);
        }
      }
      if (cleanup && input?.parentNode) {
        input.parentNode.removeChild(input);
      }
      input?.removeEventListener('change', handleChange);
      if (input) input.value = '';
      resolve(results);
    };

    input.addEventListener('change', handleChange);
    input.click();
  });
}

/**
 * Universal Drag-and-Drop Parser
 * Recursively parses FileSystemEntry items (files and directories) or DataTransfer.files
 */
export async function parseDropEvent(dataTransfer: DataTransfer): Promise<ProjectFile[]> {
  const loaded: ProjectFile[] = [];

  // 1. Try DataTransferItem API with webkitGetAsEntry for recursive folder support
  if (dataTransfer.items && dataTransfer.items.length > 0) {
    const entries: any[] = [];
    for (let i = 0; i < dataTransfer.items.length; i++) {
      const item = dataTransfer.items[i];
      if (item.kind === 'file') {
        const entry = (item as any).webkitGetAsEntry ? (item as any).webkitGetAsEntry() : null;
        if (entry) {
          entries.push(entry);
        } else {
          const file = item.getAsFile();
          if (file && isSupportedTextFile(file.name)) {
            const pf = await readFileAsProjectFile(file, file.name);
            loaded.push(pf);
          }
        }
      }
    }

    if (entries.length > 0) {
      async function traverseEntry(entry: any, currentPath = ''): Promise<void> {
        if (!entry) return;
        if (isIgnoredPath(entry.name)) return;

        const path = currentPath ? `${currentPath}/${entry.name}` : entry.name;

        if (entry.isFile) {
          if (isSupportedTextFile(entry.name)) {
            await new Promise<void>((res) => {
              entry.file(
                async (f: File) => {
                  const pf = await readFileAsProjectFile(f, path);
                  loaded.push(pf);
                  res();
                },
                () => res()
              );
            });
          }
        } else if (entry.isDirectory) {
          const dirReader = entry.createReader();
          const readAllEntries = async (): Promise<any[]> => {
            const all: any[] = [];
            let batch: any[] = [];
            do {
              batch = await new Promise((res) => {
                dirReader.readEntries((b: any[]) => res(b || []), () => res([]));
              });
              all.push(...batch);
            } while (batch.length > 0);
            return all;
          };

          const childEntries = await readAllEntries();
          for (const child of childEntries) {
            await traverseEntry(child, path);
          }
        }
      }

      for (const entry of entries) {
        if (entry.isDirectory) {
          const dirReader = entry.createReader();
          const readAllEntries = async (): Promise<any[]> => {
            const all: any[] = [];
            let batch: any[] = [];
            do {
              batch = await new Promise((res) => {
                dirReader.readEntries((b: any[]) => res(b || []), () => res([]));
              });
              all.push(...batch);
            } while (batch.length > 0);
            return all;
          };

          const childEntries = await readAllEntries();
          for (const child of childEntries) {
            await traverseEntry(child, '');
          }
        } else {
          await traverseEntry(entry, '');
        }
      }

      if (loaded.length > 0) {
        return loaded;
      }
    }
  }

  // 2. Fallback to standard DataTransfer.files
  if (dataTransfer.files && dataTransfer.files.length > 0) {
    for (let i = 0; i < dataTransfer.files.length; i++) {
      const f = dataTransfer.files[i];
      if (isSupportedTextFile(f.name)) {
        const pf = await readFileAsProjectFile(f, f.name);
        loaded.push(pf);
      }
    }
  }

  return loaded;
}

/**
 * Saves directly to disk if file has a native FileSystemFileHandle
 */
export async function saveDirectToDisk(fileHandle: any, content: string): Promise<boolean> {
  if (!fileHandle || typeof fileHandle.createWritable !== 'function') {
    return false;
  }
  try {
    const writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
    return true;
  } catch (err) {
    console.error('saveDirectToDisk failed:', err);
    return false;
  }
}

/**
 * Direct 1-click Download for any source file (ensures file extension like .cpp is preserved)
 */
export function downloadFileDirect(fileName: string, content: string): void {
  const cleanName = (fileName || 'main.cpp').trim();
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = cleanName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Universal Export with 1-click Download fallback
 * Tries showSaveFilePicker, or falls back to Blob + <a download>
 */
export async function exportFileUniversal(
  fileName: string,
  content: string
): Promise<any | null> {
  // Tier 1: Try Native FSA Save Picker
  if (typeof window !== 'undefined' && 'showSaveFilePicker' in window) {
    try {
      const handle = await (window as any).showSaveFilePicker({
        suggestedName: fileName,
        types: [
          {
            description: 'C/C++ Source File',
            accept: {
              'text/plain': SUPPORTED_EXTENSIONS,
            },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      return handle;
    } catch (err: any) {
      if (err.name === 'AbortError') return null;
      console.warn('showSaveFilePicker failed, falling back to Blob download:', err);
    }
  }

  // Tier 2: Universal Blob + <a download>
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return null;
}

/**
 * In-memory / localStorage workspace cache for Brave & Firefox fallback
 */
export function saveWorkspaceCache(files: ProjectFile[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const serializable = files.map(({ fileHandle, ...rest }) => rest);
    localStorage.setItem(WORKSPACE_CACHE_KEY, JSON.stringify(serializable));
  } catch (err) {
    console.warn('Failed to cache workspace to localStorage:', err);
  }
}

export function loadWorkspaceCache(): ProjectFile[] | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(WORKSPACE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch (err) {
    console.warn('Failed to load workspace cache:', err);
  }
  return null;
}

/**
 * Saves all workspace files into a chosen folder on the user's computer via native File System Access API
 */
export async function saveFolderToDirectoryPicker(
  files: ProjectFile[]
): Promise<{ count: number; dirName: string } | null> {
  if (typeof window === 'undefined' || !('showDirectoryPicker' in window)) {
    return null;
  }
  try {
    const dirHandle = await (window as any).showDirectoryPicker({
      mode: 'readwrite',
    });

    let count = 0;
    for (const file of files) {
      if (!file.name) continue;
      // Handle paths like "src/main.cpp" or "main.cpp"
      const pathParts = file.name.replace(/\\/g, '/').split('/').filter(Boolean);
      if (pathParts.length === 0) continue;

      let currentDir = dirHandle;
      for (let i = 0; i < pathParts.length - 1; i++) {
        currentDir = await currentDir.getDirectoryHandle(pathParts[i], { create: true });
      }

      const fileName = pathParts[pathParts.length - 1];
      const fileHandle = await currentDir.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(file.content ?? '');
      await writable.close();
      count++;
    }

    return { count, dirName: dirHandle.name };
  } catch (err: any) {
    if (err.name === 'AbortError') return null;
    console.error('saveFolderToDirectoryPicker failed:', err);
    throw err;
  }
}

/**
 * Downloads all workspace files as a single ZIP archive to the user's machine
 */
export async function downloadFolderAsZip(
  files: ProjectFile[],
  zipName = 'cpp-code-workspace.zip'
): Promise<void> {
  const zip = new JSZip();
  for (const file of files) {
    if (!file.name) continue;
    zip.file(file.name.replace(/\\/g, '/'), file.content ?? '');
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = zipName.endsWith('.zip') ? zipName : `${zipName}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Universal Save Code Folder:
 * 1. Native showDirectoryPicker (Chrome / Edge) -> lets user pick ANY folder on their PC and saves all files into it
 * 2. Fallback to ZIP download (Firefox / Safari / Mobile / when directory picker is unavailable)
 */
export async function saveCodeFolderUniversal(
  files: ProjectFile[],
  defaultFolderName = 'cpp-code-workspace'
): Promise<{ method: 'disk' | 'zip'; name: string; count: number } | null> {
  if (!files || files.length === 0) return null;

  if (typeof window !== 'undefined' && 'showDirectoryPicker' in window) {
    try {
      const result = await saveFolderToDirectoryPicker(files);
      if (result) {
        return { method: 'disk', name: result.dirName, count: result.count };
      }
      return null;
    } catch (err: any) {
      if (err.name === 'AbortError') return null;
      console.warn('showDirectoryPicker failed, falling back to ZIP:', err);
    }
  }

  // Fallback to ZIP download
  await downloadFolderAsZip(files, `${defaultFolderName}.zip`);
  return { method: 'zip', name: `${defaultFolderName}.zip`, count: files.length };
}

/**
 * Escapes HTML characters for safe document embedding
 */
function escapeDocumentHtml(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Export code as a formatted, printable PDF with line numbers and header (ideal for school assignment submissions)
 */
export async function exportCodeAsPdf(
  fileName: string,
  content: string,
  languageName = 'C++'
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  const lineHeight = 13;
  let y = margin;
  let pageNum = 1;

  const drawHeader = (pNum: number) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(30, 41, 59);
    doc.text(fileName, margin, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    const subtitle = `Language: ${languageName}   |   Exported: ${new Date().toLocaleDateString()}   |   Page ${pNum}`;
    doc.text(subtitle, margin, y + 14);

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.75);
    doc.line(margin, y + 22, pageWidth - margin, y + 22);
    y += 36;
  };

  drawHeader(pageNum);

  const lines = (content || '').split('\n');
  const lineNumWidth = 35;
  const codeX = margin + lineNumWidth;
  const maxCodeWidth = contentWidth - lineNumWidth;

  doc.setFont('courier', 'normal');
  doc.setFontSize(8.5);

  for (let i = 0; i < lines.length; i++) {
    const lineNum = String(i + 1);
    const lineText = lines[i];

    if (y > pageHeight - margin - 20) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8);
      doc.setTextColor(148, 163, 184);
      doc.text(`Page ${pageNum}`, pageWidth / 2, pageHeight - 20, { align: 'center' });

      doc.addPage();
      pageNum++;
      y = margin;
      drawHeader(pageNum);
      doc.setFont('courier', 'normal');
      doc.setFontSize(8.5);
    }

    doc.setTextColor(148, 163, 184);
    doc.text(lineNum, margin + lineNumWidth - 8, y, { align: 'right' });

    doc.setTextColor(15, 23, 42);
    const splitLines = doc.splitTextToSize(lineText || ' ', maxCodeWidth);
    for (let s = 0; s < splitLines.length; s++) {
      if (s > 0) {
        y += lineHeight;
        if (y > pageHeight - margin - 20) {
          doc.addPage();
          pageNum++;
          y = margin;
          drawHeader(pageNum);
          doc.setFont('courier', 'normal');
          doc.setFontSize(8.5);
        }
      }
      doc.text(splitLines[s], codeX, y);
    }

    y += lineHeight;
  }

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(`Page ${pageNum}`, pageWidth / 2, pageHeight - 20, { align: 'center' });

  const baseName = fileName.replace(/\.[^/.]+$/, '');
  doc.save(`${baseName}.pdf`);
}

/**
 * Export code as a genuine Microsoft Word (.docx) document (compatible with Word, Google Docs, Turnitin)
 */
export async function exportCodeAsDocx(
  fileName: string,
  content: string,
  languageName = 'C++'
): Promise<void> {
  const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, BorderStyle } = await import('docx');

  const lines = (content || '').split('\n');

  const tableRows = lines.map((line, idx) => {
    return new TableRow({
      children: [
        new TableCell({
          width: { size: 600, type: WidthType.DXA },
          borders: {
            top: { style: BorderStyle.NONE },
            bottom: { style: BorderStyle.NONE },
            left: { style: BorderStyle.NONE },
            right: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
          },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: String(idx + 1),
                  font: 'Consolas',
                  size: 17,
                  color: '94A3B8',
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 8500, type: WidthType.DXA },
          borders: {
            top: { style: BorderStyle.NONE },
            bottom: { style: BorderStyle.NONE },
            left: { style: BorderStyle.NONE },
            right: { style: BorderStyle.NONE },
          },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: line || ' ',
                  font: 'Consolas',
                  size: 17,
                  color: '0F172A',
                }),
              ],
            }),
          ],
        }),
      ],
    });
  });

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            children: [
              new TextRun({
                text: fileName,
                bold: true,
                size: 28,
                font: 'Arial',
                color: '0F172A',
              }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: `Language: ${languageName}   |   Exported: ${new Date().toLocaleString()}   |   Lines: ${lines.length}`,
                size: 18,
                font: 'Arial',
                color: '64748B',
              }),
            ],
          }),
          new Paragraph({ text: '' }),
          new Table({
            width: { size: 9100, type: WidthType.DXA },
            rows: tableRows,
          }),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const baseName = fileName.replace(/\.[^/.]+$/, '');
  a.download = `${baseName}.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Export code as classic Word Document (.doc) via HTML MIME type
 */
export function exportCodeAsDoc(
  fileName: string,
  content: string,
  languageName = 'C++'
): void {
  const lines = (content || '').split('\n');
  const rows = lines
    .map(
      (line, i) =>
        `<tr><td style="color:#94a3b8;text-align:right;padding-right:12px;font-family:Consolas,monospace;font-size:9pt;border-right:1px solid #cbd5e1;user-select:none;">${
          i + 1
        }</td><td style="padding-left:12px;font-family:Consolas,monospace;font-size:9pt;white-space:pre-wrap;color:#0f172a;">${escapeDocumentHtml(
          line || ' '
        )}</td></tr>`
    )
    .join('');

  const html = `
<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
<head><meta charset='utf-8'><title>${escapeDocumentHtml(fileName)}</title>
<style>
body { font-family: Arial, sans-serif; margin: 30px; }
.header { font-size: 16pt; font-weight: bold; color: #0f172a; margin-bottom: 4px; }
.meta { font-size: 9pt; color: #64748b; margin-bottom: 16px; border-bottom: 1px solid #cbd5e1; padding-bottom: 8px; }
table { border-collapse: collapse; width: 100%; }
</style>
</head>
<body>
<div class="header">${escapeDocumentHtml(fileName)}</div>
<div class="meta">Language: ${escapeDocumentHtml(languageName)} | Exported: ${new Date().toLocaleString()} | Lines: ${lines.length}</div>
<table>${rows}</table>
</body>
</html>`;

  const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const baseName = fileName.replace(/\.[^/.]+$/, '');
  a.download = `${baseName}.doc`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Opens formatted code in browser's native Print dialog (Save as PDF)
 */
export function printCodeFormatted(
  fileName: string,
  content: string,
  languageName = 'C++'
): void {
  const printWindow = window.open('', '_blank');
  if (!printWindow) return;
  const lines = (content || '').split('\n');
  const rows = lines
    .map(
      (line, i) =>
        `<tr><td class="num">${i + 1}</td><td class="code">${escapeDocumentHtml(line || ' ')}</td></tr>`
    )
    .join('');

  printWindow.document.write(`
<!DOCTYPE html>
<html>
<head>
<title>${escapeDocumentHtml(fileName)} - Print</title>
<style>
  @page { size: A4; margin: 15mm; }
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 0; padding: 10px; }
  .header { font-size: 16px; font-weight: bold; margin-bottom: 4px; }
  .meta { font-size: 11px; color: #64748b; border-bottom: 1px solid #cbd5e1; padding-bottom: 6px; margin-bottom: 12px; }
  table { border-collapse: collapse; width: 100%; font-family: 'Consolas', 'Courier New', monospace; font-size: 11px; line-height: 1.4; }
  td.num { width: 35px; color: #94a3b8; text-align: right; padding-right: 10px; border-right: 1px solid #e2e8f0; vertical-align: top; user-select: none; }
  td.code { padding-left: 10px; white-space: pre-wrap; word-break: break-all; vertical-align: top; }
</style>
</head>
<body>
  <div class="header">${escapeDocumentHtml(fileName)}</div>
  <div class="meta">Language: ${escapeDocumentHtml(languageName)} | Exported: ${new Date().toLocaleString()} | Lines: ${lines.length}</div>
  <table>${rows}</table>
  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 200);
    };
  </script>
</body>
</html>
  `);
  printWindow.document.close();
}
