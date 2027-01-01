import { getLanguageDefinition } from '@shared/languages';
import type { ExportOptions, WorkspaceFile } from '@shared/types';
import type { ExportServiceContract } from '@/types/workbench';

export interface ExportCompilerOutput {
  stdout: string;
  stderr: string;
  exitCode?: number | null;
}

function sanitizeWinAnsi(text: string): string {
  // jsPDF standard Courier/Helvetica uses WinAnsi; replace tabs & unsupported control chars cleanly
  return text.replace(/\t/g, '    ').replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '?');
}

function replaceExtension(fileName: string, ext: string): string {
  const dot = fileName.lastIndexOf('.');
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  return `${base}.${ext}`;
}

function hasCompilerOutput(compilerOutput?: ExportCompilerOutput): compilerOutput is ExportCompilerOutput {
  if (!compilerOutput) return false;
  return Boolean(
    compilerOutput.stdout ||
      compilerOutput.stderr ||
      (compilerOutput.exitCode !== null && compilerOutput.exitCode !== undefined)
  );
}

/**
 * Sanitizes a user-provided export file name by stripping unsafe filesystem
 * characters, trimming whitespace, defaulting empty base names to "export",
 * and ensuring the `.ext` suffix when `ext` is provided (case-insensitive).
 */
export function sanitizeExportFileName(rawName: string, ext?: string): string {
  const cleaned = (rawName ?? '')
    .replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, '')
    .trim();

  const normalizedExt = ext ? ext.replace(/^\.+/, '').trim() : '';

  if (!normalizedExt) {
    if (!cleaned || cleaned === '.' || cleaned === '..') {
      return 'export';
    }
    return cleaned;
  }

  const suffix = `.${normalizedExt}`;
  if (cleaned.toLowerCase().endsWith(suffix.toLowerCase())) {
    const base = cleaned.slice(0, cleaned.length - suffix.length).trim();
    if (!base || base === '.' || base === '..') {
      return `export${suffix}`;
    }
    return cleaned;
  }

  const trimmedTrailingDots = cleaned.replace(/\.+$/, '');
  const base =
    !trimmedTrailingDots || trimmedTrailingDots === '.' || trimmedTrailingDots === '..'
      ? 'export'
      : trimmedTrailingDots;
  return `${base}${suffix}`;
}

function resolveRawDownloadName(rawName: string, sourceFileName: string): string {
  const sourceDot = sourceFileName.lastIndexOf('.');
  const sourceExt =
    sourceDot > 0 && sourceDot < sourceFileName.length - 1
      ? sourceFileName.slice(sourceDot + 1)
      : '';

  const candidate = rawName.trim() ? rawName : sourceFileName;
  const sanitized = sanitizeExportFileName(candidate);
  const dot = sanitized.lastIndexOf('.');
  const hasExt = dot > 0 && dot < sanitized.length - 1;

  if (!hasExt && sourceExt) {
    return sanitizeExportFileName(sanitized, sourceExt);
  }
  return sanitized;
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    throw new Error('Browser download API is unavailable in this environment.');
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type RgbColor = [number, number, number];

interface ExportThemePalette {
  isLight: boolean;
  pdf: {
    pageBg: RgbColor;
    textPrimary: RgbColor;
    textSecondary: RgbColor;
    textMuted: RgbColor;
    border: RgbColor;
    stdout: RgbColor;
    stderr: RgbColor;
  };
  docx: {
    pageBg: string;
    gutterBg: string;
    codeBg: string;
    outputBg: string;
    textPrimary: string;
    textSecondary: string;
    textMuted: string;
    borderStrong: string;
    borderSubtle: string;
    stdout: string;
    stderr: string;
  };
}

const LIGHT_EXPORT_THEME: ExportThemePalette = {
  isLight: true,
  pdf: {
    pageBg: [255, 255, 255],
    textPrimary: [20, 24, 31],
    textSecondary: [74, 84, 99],
    textMuted: [82, 93, 109],
    border: [209, 215, 224],
    stdout: [22, 101, 52],
    stderr: [180, 35, 24],
  },
  docx: {
    pageBg: 'FFFFFF',
    gutterBg: 'F7F8FA',
    codeBg: 'FFFFFF',
    outputBg: 'F7F8FA',
    textPrimary: '14181F',
    textSecondary: '4A5463',
    textMuted: '525D6D',
    borderStrong: 'D1D7E0',
    borderSubtle: 'E4E8EE',
    stdout: '166534',
    stderr: 'B42318',
  },
};

const DARK_EXPORT_THEME: ExportThemePalette = {
  isLight: false,
  pdf: {
    pageBg: [15, 18, 22],
    textPrimary: [230, 235, 242],
    textSecondary: [150, 163, 181],
    textMuted: [124, 138, 158],
    border: [44, 53, 66],
    stdout: [90, 196, 125],
    stderr: [242, 128, 118],
  },
  docx: {
    pageBg: '0F1216',
    gutterBg: '161B22',
    codeBg: '1F2630',
    outputBg: '161B22',
    textPrimary: 'E6EBF2',
    textSecondary: '96A3B5',
    textMuted: '7C8A9E',
    borderStrong: '2C3542',
    borderSubtle: '252E3B',
    stdout: '5AC47D',
    stderr: 'F28076',
  },
};

function resolveExportTheme(forceLightTheme: boolean): ExportThemePalette {
  return forceLightTheme ? LIGHT_EXPORT_THEME : DARK_EXPORT_THEME;
}

/**
 * Combines 1 or more workspace files into a single A4 PDF document with
 * per-file headers, metadata, optional line numbers, and an optional compiler output appendix.
 */
export async function buildBatchPdfArrayBuffer(
  options: ExportOptions,
  files: WorkspaceFile[],
  compilerOutput?: ExportCompilerOutput
): Promise<ArrayBuffer> {
  if (files.length === 0) {
    throw new Error('At least one file is required for PDF export.');
  }

  const theme = resolveExportTheme(options.forceLightTheme);
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 40;
  const marginTop = 44;
  const marginBottom = 42;
  const contentWidth = pageWidth - marginX * 2;
  const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const lineHeight = 12.5;
  const gutterWidth = options.includeLineNumbers ? 38 : 0;

  const paintPageBackground = () => {
    if (!theme.isLight) {
      doc.setFillColor(...theme.pdf.pageBg);
      doc.rect(0, 0, pageWidth, pageHeight, 'F');
    }
  };

  paintPageBackground();

  const ensureSpace = (y: number, needed: number): number => {
    if (y + needed > pageHeight - marginBottom) {
      doc.addPage();
      paintPageBackground();
      return marginTop;
    }
    return y;
  };

  let y = marginTop;

  for (let fileIdx = 0; fileIdx < files.length; fileIdx += 1) {
    const file = files[fileIdx];
    if (fileIdx > 0) {
      doc.addPage();
      paintPageBackground();
      y = marginTop;
    }

    const langDef = getLanguageDefinition(file.language);
    const rawLines = file.content.split(/\r?\n/);
    const displayName = files.length > 1 ? file.path || file.name : file.name;
    const fileCounter = files.length > 1 ? `File ${fileIdx + 1} of ${files.length}   |   ` : '';

    // Document Header (light print-safe when forceLightTheme is true, Obsidian Dark otherwise)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(...theme.pdf.textPrimary);
    doc.text(sanitizeWinAnsi(displayName), marginX, y);
    y += 16;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...theme.pdf.textSecondary);
    doc.text(
      sanitizeWinAnsi(
        `${fileCounter}Language: ${langDef.name} (${langDef.runtime})   |   Lines: ${rawLines.length}   |   Exported: ${timestamp}`
      ),
      marginX,
      y
    );
    y += 10;

    doc.setDrawColor(...theme.pdf.border);
    doc.setLineWidth(0.75);
    doc.line(marginX, y, pageWidth - marginX, y);
    y += 18;

    // Source Code Lines
    doc.setFont('courier', 'normal');
    doc.setFontSize(9);

    for (let idx = 0; idx < rawLines.length; idx += 1) {
      const lineNum = idx + 1;
      const text = sanitizeWinAnsi(rawLines[idx] ?? '');
      const wrapped = doc.splitTextToSize(text || ' ', contentWidth - gutterWidth) as string[];

      for (let wIdx = 0; wIdx < wrapped.length; wIdx += 1) {
        y = ensureSpace(y, lineHeight);
        if (options.includeLineNumbers && wIdx === 0) {
          doc.setTextColor(...theme.pdf.textMuted);
          doc.text(String(lineNum).padStart(4, ' '), marginX, y);
        }
        doc.setTextColor(...theme.pdf.textPrimary);
        doc.text(wrapped[wIdx], marginX + gutterWidth, y);
        y += lineHeight;
      }
    }
  }

  // Optional Compiler Output Appendix
  if (options.includeCompilerOutput && hasCompilerOutput(compilerOutput)) {
    y = ensureSpace(y + 12, 40);
    doc.setDrawColor(...theme.pdf.border);
    doc.line(marginX, y, pageWidth - marginX, y);
    y += 18;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...theme.pdf.textPrimary);
    const exitText =
      compilerOutput.exitCode !== null && compilerOutput.exitCode !== undefined
        ? ` (exit code ${compilerOutput.exitCode})`
        : '';
    doc.text(`Compiler & Runtime Output${exitText}`, marginX, y);
    y += 16;

    const writeOutputBlock = (label: string, body: string, color: RgbColor) => {
      if (!body.trim()) return;
      y = ensureSpace(y, 26);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(...color);
      doc.text(label, marginX, y);
      y += 13;

      doc.setFont('courier', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...theme.pdf.textPrimary);
      for (const outLine of body.split(/\r?\n/)) {
        const wrapped = doc.splitTextToSize(sanitizeWinAnsi(outLine) || ' ', contentWidth) as string[];
        for (const chunk of wrapped) {
          y = ensureSpace(y, 11.5);
          doc.text(chunk, marginX, y);
          y += 11.5;
        }
      }
      y += 6;
    };

    writeOutputBlock('STDOUT', compilerOutput.stdout, theme.pdf.stdout);
    writeOutputBlock('STDERR', compilerOutput.stderr, theme.pdf.stderr);
  }

  // Page numbers
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...theme.pdf.textMuted);
    doc.text(
      `Page ${page} of ${totalPages}  —  C++ AI Studio`,
      pageWidth - marginX,
      pageHeight - 20,
      { align: 'right' }
    );
  }

  return doc.output('arraybuffer');
}

export async function buildPdfArrayBuffer(
  options: ExportOptions,
  file: WorkspaceFile,
  compilerOutput?: ExportCompilerOutput
): Promise<ArrayBuffer> {
  return buildBatchPdfArrayBuffer(options, [file], compilerOutput);
}

/**
 * Combines 1 or more workspace files into a single DOCX document with
 * heading, metadata, code table per file, and an optional compiler output appendix.
 */
export async function buildBatchDocxArrayBuffer(
  options: ExportOptions,
  files: WorkspaceFile[],
  compilerOutput?: ExportCompilerOutput
): Promise<ArrayBuffer> {
  if (files.length === 0) {
    throw new Error('At least one file is required for DOCX export.');
  }

  const theme = resolveExportTheme(options.forceLightTheme);
  const {
    AlignmentType,
    BorderStyle,
    Document,
    HeadingLevel,
    Packer,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = await import('docx');

  const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const children: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [];

  for (let fileIdx = 0; fileIdx < files.length; fileIdx += 1) {
    const file = files[fileIdx];
    const langDef = getLanguageDefinition(file.language);
    const lines = file.content.split(/\r?\n/);
    const displayName = files.length > 1 ? file.path || file.name : file.name;
    const fileCounter = files.length > 1 ? `File ${fileIdx + 1} of ${files.length}  •  ` : '';

    const tableRows = lines.map((lineText, idx) => {
      const cells = [];
      if (options.includeLineNumbers) {
        cells.push(
          new TableCell({
            width: { size: 9, type: WidthType.PERCENTAGE },
            shading: { fill: theme.docx.gutterBg, type: ShadingType.CLEAR },
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: String(idx + 1),
                    font: 'Consolas',
                    size: 18,
                    color: theme.docx.textMuted,
                  }),
                ],
              }),
            ],
          })
        );
      }

      cells.push(
        new TableCell({
          width: {
            size: options.includeLineNumbers ? 91 : 100,
            type: WidthType.PERCENTAGE,
          },
          shading: theme.isLight
            ? undefined
            : { fill: theme.docx.codeBg, type: ShadingType.CLEAR },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: lineText.replace(/\t/g, '    ') || ' ',
                  font: 'Consolas',
                  size: 19,
                  color: theme.docx.textPrimary,
                }),
              ],
            }),
          ],
        })
      );

      return new TableRow({ children: cells });
    });

    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        pageBreakBefore: fileIdx > 0,
        children: [
          new TextRun({
            text: displayName,
            font: 'Segoe UI',
            bold: true,
            size: 32,
            color: theme.docx.textPrimary,
          }),
        ],
      }),
      new Paragraph({
        spacing: { after: 200 },
        children: [
          new TextRun({
            text: `${fileCounter}Language: ${langDef.name} (${langDef.runtime})  •  Lines: ${lines.length}  •  Exported: ${timestamp}`,
            font: 'Segoe UI',
            size: 19,
            color: theme.docx.textSecondary,
          }),
        ],
      }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: {
          top: { style: BorderStyle.SINGLE, size: 4, color: theme.docx.borderStrong },
          bottom: { style: BorderStyle.SINGLE, size: 4, color: theme.docx.borderStrong },
          left: { style: BorderStyle.SINGLE, size: 4, color: theme.docx.borderStrong },
          right: { style: BorderStyle.SINGLE, size: 4, color: theme.docx.borderStrong },
          insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: theme.docx.borderSubtle },
          insideVertical: { style: BorderStyle.SINGLE, size: 2, color: theme.docx.borderSubtle },
        },
        rows: tableRows,
      })
    );
  }

  if (options.includeCompilerOutput && hasCompilerOutput(compilerOutput)) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 280, after: 120 },
        children: [
          new TextRun({
            text:
              compilerOutput.exitCode !== null && compilerOutput.exitCode !== undefined
                ? `Compiler Output (Exit Code: ${compilerOutput.exitCode})`
                : 'Compiler Output',
            font: 'Segoe UI',
            bold: true,
            size: 24,
            color: theme.docx.textPrimary,
          }),
        ],
      })
    );

    const pushOutput = (heading: string, content: string, color: string) => {
      if (!content.trim()) return;
      children.push(
        new Paragraph({
          spacing: { before: 100, after: 60 },
          children: [
            new TextRun({
              text: heading,
              font: 'Segoe UI',
              bold: true,
              size: 20,
              color,
            }),
          ],
        })
      );
      for (const line of content.split(/\r?\n/)) {
        children.push(
          new Paragraph({
            shading: { fill: theme.docx.outputBg, type: ShadingType.CLEAR },
            children: [
              new TextRun({
                text: line || ' ',
                font: 'Consolas',
                size: 18,
                color: theme.docx.textPrimary,
              }),
            ],
          })
        );
      }
    };

    pushOutput('STDOUT', compilerOutput.stdout, theme.docx.stdout);
    pushOutput('STDERR', compilerOutput.stderr, theme.docx.stderr);
  }

  const doc = new Document({
    background: theme.isLight ? undefined : { color: theme.docx.pageBg },
    sections: [
      {
        properties: {},
        children,
      },
    ],
  });

  return Packer.toArrayBuffer(doc);
}

export async function buildDocxArrayBuffer(
  options: ExportOptions,
  file: WorkspaceFile,
  compilerOutput?: ExportCompilerOutput
): Promise<ArrayBuffer> {
  return buildBatchDocxArrayBuffer(options, [file], compilerOutput);
}

export function sanitizeZipEntryPath(rawPath: string, fallbackName = 'file.txt'): string {
  const normalized = (rawPath ?? '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/\\/g, '/')
    .replace(/^[A-Za-z]:+/, '')
    .replace(/^\/+/, '');

  const safeSegments = normalized
    .split('/')
    .map((seg) => seg.replace(/^[A-Za-z]:+/, '').replace(/[:*?"<>|]/g, '').trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');

  if (safeSegments.length === 0) {
    return sanitizeExportFileName(fallbackName) || 'file.txt';
  }
  return safeSegments.join('/');
}

export async function buildWorkspaceZipArrayBuffer(
  files: WorkspaceFile[]
): Promise<ArrayBuffer> {
  const jszipModule = await import('jszip');
  const JSZip = (jszipModule.default ?? jszipModule) as typeof import('jszip');
  const zip = new JSZip();

  for (const file of files) {
    const entryName = sanitizeZipEntryPath(file.path || file.name, file.name || 'file.txt');
    zip.file(entryName, file.content);
  }

  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}

export const exportService: ExportServiceContract = {
  async exportFile(options, file, compilerOutput) {
    const targetName = options.fileName || file.name;

    if (options.format === 'raw') {
      const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
      triggerBrowserDownload(blob, resolveRawDownloadName(targetName, file.name));
      return;
    }

    if (options.format === 'zip') {
      const buf = await buildWorkspaceZipArrayBuffer([file]);
      const blob = new Blob([buf], { type: 'application/zip' });
      triggerBrowserDownload(blob, sanitizeExportFileName(replaceExtension(targetName, 'zip'), 'zip'));
      return;
    }

    if (options.format === 'docx') {
      const buf = await buildDocxArrayBuffer(options, file, compilerOutput);
      const blob = new Blob([buf], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      triggerBrowserDownload(blob, sanitizeExportFileName(replaceExtension(targetName, 'docx'), 'docx'));
      return;
    }

    const buf = await buildPdfArrayBuffer(options, file, compilerOutput);
    const blob = new Blob([buf], { type: 'application/pdf' });
    triggerBrowserDownload(blob, sanitizeExportFileName(replaceExtension(targetName, 'pdf'), 'pdf'));
  },

  async exportBatch(options, files, compilerOutput) {
    if (!files || files.length === 0) {
      throw new Error('At least one file must be selected for export.');
    }

    if (options.format === 'raw') {
      if (files.length === 1) {
        const singleFile = files[0];
        const blob = new Blob([singleFile.content], { type: 'text/plain;charset=utf-8' });
        triggerBrowserDownload(blob, resolveRawDownloadName(options.fileName, singleFile.name));
        return;
      }

      for (const file of files) {
        const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
        triggerBrowserDownload(blob, sanitizeExportFileName(file.name));
      }
      return;
    }

    if (options.format === 'zip') {
      const buf = await buildWorkspaceZipArrayBuffer(files);
      const blob = new Blob([buf], { type: 'application/zip' });
      triggerBrowserDownload(blob, sanitizeExportFileName(options.fileName, 'zip'));
      return;
    }

    if (options.format === 'docx') {
      const buf = await buildBatchDocxArrayBuffer(options, files, compilerOutput);
      const blob = new Blob([buf], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      triggerBrowserDownload(blob, sanitizeExportFileName(options.fileName, 'docx'));
      return;
    }

    const buf = await buildBatchPdfArrayBuffer(options, files, compilerOutput);
    const blob = new Blob([buf], { type: 'application/pdf' });
    triggerBrowserDownload(blob, sanitizeExportFileName(options.fileName, 'pdf'));
  },

  async exportWorkspaceZip(files, archiveName = 'cpp-ai-studio-workspace.zip') {
    const buf = await buildWorkspaceZipArrayBuffer(files);
    const blob = new Blob([buf], { type: 'application/zip' });
    triggerBrowserDownload(blob, sanitizeExportFileName(archiveName, 'zip'));
  },
};
