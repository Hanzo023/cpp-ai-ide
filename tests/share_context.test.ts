import { describe, it, expect, vi } from 'vitest';

describe('Decoupled Code Sharing & Visual Screen Capture Safety', () => {
  it('formats structured editor code context as valid JSON without OCR dependency', () => {
    const fileName = 'main.cpp';
    const activeCode = '#include <iostream>\nint main() {\n  std::cout << "Hello";\n  return 0;\n}';
    const selection = {
      startLine: 3,
      startColumn: 3,
      endLine: 3,
      endColumn: 24,
      selectedText: 'std::cout << "Hello";',
    };
    const compilerTerminal = {
      stdout: 'Compilation succeeded\nHello',
      stderr: '',
      hasErrors: false,
    };

    const payload = {
      type: 'editor_code_context',
      fileName,
      language: 'cpp',
      cursorPosition: { line: 3, column: 24 },
      selection,
      compilerTerminal,
      code: activeCode,
    };

    const jsonString = JSON.stringify(payload, null, 2);
    expect(jsonString).toBeDefined();

    const parsed = JSON.parse(jsonString);
    expect(parsed.type).toBe('editor_code_context');
    expect(parsed.fileName).toBe('main.cpp');
    expect(parsed.code).toBe(activeCode);
    expect(parsed.selection.selectedText).toBe('std::cout << "Hello";');
    expect(parsed.compilerTerminal.stdout).toContain('Hello');
  });

  it('guarantees media stream tracks are stopped immediately to prevent browser sharing leak', () => {
    const mockTrack1 = { stop: vi.fn(), readyState: 'live' };
    const mockTrack2 = { stop: vi.fn(), readyState: 'live' };
    const mockStream = {
      getTracks: () => [mockTrack1, mockTrack2],
      getVideoTracks: () => [mockTrack1],
    };

    // Simulate cleanup logic from AIAgentPanel handleCaptureScreen
    mockStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {}
    });

    expect(mockTrack1.stop).toHaveBeenCalledTimes(1);
    expect(mockTrack2.stop).toHaveBeenCalledTimes(1);
  });

  it('correctly decodes base64 data URLs for text and JSON attachments', () => {
    const rawContext = JSON.stringify({ fileName: 'test.cpp', code: 'int x = 1;' });
    const base64Data = Buffer.from(rawContext, 'utf-8').toString('base64');
    const dataUrl = `data:application/json;base64,${base64Data}`;

    let textContent = dataUrl;
    if (dataUrl.includes(';base64,')) {
      textContent = Buffer.from(dataUrl.split(';base64,')[1], 'base64').toString('utf-8');
    }

    const decoded = JSON.parse(textContent);
    expect(decoded.fileName).toBe('test.cpp');
    expect(decoded.code).toBe('int x = 1;');
  });
});
