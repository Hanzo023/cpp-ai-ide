import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractCppWithUserByok,
  importFromDriveUrl,
  importLocalFile,
} from '@/services/fileImportService';

describe('importLocalFile', () => {
  it('reads direct source files with exact confidence and detected language', async () => {
    const file = new File(['print(42)\n'], 'solver.py', { type: 'text/x-python' });
    const items = await importLocalFile(file);

    expect(items).toEqual([
      {
        filename: 'solver.py',
        content: 'print(42)\n',
        language: 'python',
        confidence: 'exact',
        warnings: [],
        sourceKind: 'file',
      },
    ]);
  });

  it('extracts markdown fenced blocks as exact and plain prose/code as heuristic', async () => {
    const mdFile = new File(
      ['Notes\n```cpp\n#include <iostream>\nint main() { return 0; }\n```\n'],
      'notes.md',
      { type: 'text/markdown' }
    );
    const mdItems = await importLocalFile(mdFile);
    expect(mdItems).toHaveLength(1);
    expect(mdItems[0].confidence).toBe('exact');
    expect(mdItems[0].language).toBe('cpp');
    expect(mdItems[0].content).toContain('int main()');

    const txtFile = new File(
      ['Exercise:\n#include <stdio.h>\nint main() {\n  return 0;\n}\n'],
      'hw.txt',
      { type: 'text/plain' }
    );
    const txtItems = await importLocalFile(txtFile);
    expect(txtItems).toHaveLength(1);
    expect(txtItems[0].confidence).toBe('heuristic');
    expect(txtItems[0].warnings.length).toBeGreaterThan(0);
  });

  it('extracts ZIP entries, skips __MACOSX/, and rejects path traversal and >50 files', async () => {
    const zip = new JSZip();
    zip.file('src/main.cpp', '#include <iostream>\nint main(){}\n');
    zip.file('__MACOSX/._main.cpp', 'junk');
    zip.file('.DS_Store', 'junk');
    const zipBytes = await zip.generateAsync({ type: 'arraybuffer' });
    const zipFile = new File([zipBytes], 'bundle.zip', { type: 'application/zip' });

    const items = await importLocalFile(zipFile);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      filename: 'src/main.cpp',
      language: 'cpp',
      confidence: 'exact',
      sourceKind: 'zip',
    });

    // Path traversal rejection (patch raw ZIP bytes because JSZip strips '../' on write)
    const evilZip = new JSZip();
    evilZip.file('aa/escape.cpp', 'int main(){}');
    const evilBytes = Buffer.from(await evilZip.generateAsync({ type: 'uint8array' }));
    const needle = Buffer.from('aa/escape.cpp', 'utf8');
    const traversal = Buffer.from('../escape.cpp', 'utf8');
    let searchFrom = 0;
    while (true) {
      const idx = evilBytes.indexOf(needle, searchFrom);
      if (idx === -1) break;
      traversal.copy(evilBytes, idx);
      searchFrom = idx + needle.length;
    }
    await expect(
      importLocalFile(new File([evilBytes], 'evil.zip', { type: 'application/zip' }))
    ).rejects.toThrow(/unsafe path/i);

    // >50 files cap
    const bigZip = new JSZip();
    for (let i = 0; i < 51; i++) {
      bigZip.file(`f${i}.cpp`, 'int x = 0;');
    }
    const bigBytes = await bigZip.generateAsync({ type: 'arraybuffer' });
    await expect(
      importLocalFile(new File([bigBytes], 'big.zip', { type: 'application/zip' }))
    ).rejects.toThrow(/51 files/i);
  });

  it('extracts paragraphs, breaks, tabs, and XML entities from DOCX archives in Node', async () => {
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>#include &lt;iostream&gt;</w:t></w:r></w:p>
    <w:p><w:r><w:t>int main() {</w:t><w:br/><w:tab/><w:t>std::cout &lt;&lt; &quot;ok&quot;;</w:t><w:br/><w:tab/><w:t>return 0;</w:t></w:r></w:p>
    <w:p><w:r><w:t>}</w:t></w:r></w:p>
  </w:body>
</w:document>`;

    const docxZip = new JSZip();
    docxZip.file('word/document.xml', documentXml);
    const docxBytes = await docxZip.generateAsync({ type: 'arraybuffer' });
    const docxFile = new File([docxBytes], 'assignment.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    const items = await importLocalFile(docxFile);
    expect(items).toHaveLength(1);
    expect(items[0].sourceKind).toBe('docx');
    expect(items[0].content).toContain('#include <iostream>');
    expect(items[0].content).toContain('\tstd::cout << "ok";');
    expect(items[0].content).toContain('return 0;');
  });
});

describe('importFromDriveUrl', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('calls /api/import/drive-link, decodes base64, and marks sourceKind as drive_link', async () => {
    const cppSource = '#include <iostream>\nint main() { return 0; }\n';
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          filename: 'cloud_main.cpp',
          mimeType: 'text/x-c++src',
          contentBase64: Buffer.from(cppSource, 'utf8').toString('base64'),
          sizeBytes: cppSource.length,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const items = await importFromDriveUrl(
      'https://drive.google.com/file/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ_012345/view'
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/import/drive-link');
    expect(items).toEqual([
      {
        filename: 'cloud_main.cpp',
        content: cppSource,
        language: 'cpp',
        confidence: 'exact',
        warnings: [],
        sourceKind: 'drive_link',
      },
    ]);
  });
});

describe('extractCppWithUserByok', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('rejects empty user API keys without making any network call', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      extractCppWithUserByok(new Blob(['img'], { type: 'image/png' }), {
        mimeType: 'image/png',
        apiKey: '   ',
      })
    ).rejects.toThrow(/personal Gemini API key/i);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('defaults BYOK extraction to gemini-3.1-flash-lite when model is omitted', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'int main() { return 0; }' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const code = await extractCppWithUserByok(new Blob(['img'], { type: 'image/png' }), {
      mimeType: 'image/png',
      apiKey: 'user-byok-secret-123',
    });

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent'
    );
    expect(code).toBe('int main() { return 0; }');
  });

  it('calls Gemini REST API directly with the caller key, normalizes aliases, fails over on 503, and strips markdown fences', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: 503, message: 'The model is currently overloaded. UNAVAILABLE' },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: '```cpp\n#include <iostream>\nint main() { return 0; }\n```',
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const code = await extractCppWithUserByok(new Blob(['fake-image'], { type: 'image/png' }), {
      mimeType: 'image/png',
      apiKey: 'user-byok-secret-123',
      model: 'gemini-2.5-flash',
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [firstUrl, firstInit] = fetchMock.mock.calls[0]!;
    const [secondUrl] = fetchMock.mock.calls[1]!;
    expect(String(firstUrl)).toContain(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
    );
    expect(String(secondUrl)).toContain(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent'
    );
    expect(((firstInit?.headers ?? {}) as Record<string, string>)['x-goog-api-key']).toBe(
      'user-byok-secret-123'
    );
    expect(code).toBe('#include <iostream>\nint main() { return 0; }');
  });
});
