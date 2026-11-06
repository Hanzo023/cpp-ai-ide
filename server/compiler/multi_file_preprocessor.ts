export interface WorkspaceFile {
  name: string;
  content: string;
  path?: string;
}

/**
 * Preprocessor that resolves #include "header.h" and merges companion implementation
 * files from the workspace into a single translation unit for the introspective AST VM.
 */
export class MultiFilePreprocessor {
  public static preprocess(
    entryCode: string,
    files: WorkspaceFile[] = [],
    entryFileName: string = 'main.cpp'
  ): string {
    if (!files || files.length <= 1) {
      return entryCode;
    }

    const fileMap = new Map<string, string>();
    for (const f of files) {
      if (f.name && typeof f.content === 'string') {
        fileMap.set(f.name.toLowerCase().trim(), f.content);
        fileMap.set(f.name.trim(), f.content);
      }
    }

    const includedFiles = new Set<string>();
    let processedCode = entryCode;

    // 1. Resolve #include "user_header.h" recursively up to depth 5
    for (let depth = 0; depth < 5; depth++) {
      let hadInclude = false;
      processedCode = processedCode.replace(
        /^[ \t]*#[ \t]*include[ \t]*["']([^"']+)["'][ \t]*$/gm,
        (match, headerName) => {
          const key = headerName.toLowerCase().trim();
          if (fileMap.has(key)) {
            hadInclude = true;
            includedFiles.add(key);
            const content = fileMap.get(key)!;
            // Strip #pragma once and common include guards
            const cleaned = content
              .replace(/^[ \t]*#[ \t]*pragma\s+once[ \t]*$/gim, '')
              .replace(/^[ \t]*#[ \t]*(?:ifndef|define|endif)[ \t]*.*$/gim, '');
            return `\n// [Inlined from workspace: ${headerName}]\n${cleaned}\n`;
          }
          return match;
        }
      );
      if (!hadInclude) break;
    }

    // 2. Merge companion implementation files (e.g. student.cpp, utils.cpp)
    // Exclude entry file and files that have their own main()
    const companionCodeBlocks: string[] = [];
    for (const f of files) {
      const lower = f.name.toLowerCase().trim();
      const isCompanion =
        (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.cxx')) &&
        lower !== entryFileName.toLowerCase().trim() &&
        f.content !== entryCode;

      if (isCompanion) {
        // Strip #include "..." that was already inlined and strip duplicate int main()
        let compContent = f.content.replace(
          /^[ \t]*#[ \t]*include[ \t]*["']([^"']+)["'][ \t]*$/gm,
          ''
        );
        // Exclude duplicate main function if companion accidentally has one
        compContent = compContent.replace(
          /int\s+main\s*\([^)]*\)\s*\{[\s\S]*?\n\}/g,
          '// [companion main excluded]'
        );
        companionCodeBlocks.push(`\n// [Linked implementation: ${f.name}]\n${compContent}\n`);
      }
    }

    if (companionCodeBlocks.length > 0) {
      processedCode = companionCodeBlocks.join('\n') + '\n' + processedCode;
    }

    return processedCode;
  }
}
