import type { SearchReplaceApplyResult, SearchReplaceBlock } from './types';

// Standard FIPS 180-4 SHA-256 constants (first 32 bits of fractional parts of cube roots of first 64 primes)
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256Fallback(bytes: Uint8Array): string {
  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = hash[0];
    let b = hash[1];
    let c = hash[2];
    let d = hash[3];
    let e = hash[4];
    let f = hash[5];
    let g = hash[6];
    let h = hash[7];

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  let hex = '';
  for (let i = 0; i < hash.length; i++) {
    hex += hash[i].toString(16).padStart(8, '0');
  }
  return hex;
}

/**
 * Computes lowercase hex SHA-256 of UTF-8 `text` in both Node and Browser environments.
 */
export async function computeSha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    const digest = await subtle.digest('SHA-256', bytes);
    const out = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < out.length; i++) {
      hex += out[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
  return sha256Fallback(bytes);
}

const FILE_PATH_PATTERN =
  /(?:^|\s|`|'|"|\*\*|###?\s*|File:\s*|Path:\s*|\/\/\s*)([A-Za-z0-9_.\-/\\]+\.(?:cpp|cc|cxx|hpp|hh|h|c|py|js|mjs|cjs|ts|tsx|jsx|sql|html|htm|css|scss|json|md|pseudo|algo|java|go|rs|cs|yaml|yml|xml|sh))\b/i;

function extractFileNameHint(line: string): string | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;

  // Fenced code info like ```cpp:src/main.cpp or ```main.cpp
  const fenceMatch = trimmed.match(/^```(?:[A-Za-z0-9_+-]+:)?([^\s`]+)$/);
  if (fenceMatch && /\.[A-Za-z0-9]+$/.test(fenceMatch[1])) {
    return fenceMatch[1];
  }

  const explicitMatch = trimmed.match(
    /^(?:File|Path|Target|Filename)\s*:\s*`?([^`\s*]+)`?/i
  );
  if (explicitMatch) {
    return explicitMatch[1];
  }

  const pathMatch = trimmed.match(FILE_PATH_PATTERN);
  if (pathMatch) {
    return pathMatch[1];
  }

  return undefined;
}

/**
 * Extracts `<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE` blocks from markdown,
 * capturing optional preceding file headers and explanation context.
 */
export function extractSearchReplaceBlocks(markdown: string): SearchReplaceBlock[] {
  if (!markdown) return [];

  const lines = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const blocks: SearchReplaceBlock[] = [];

  let mode: 'outside' | 'search' | 'replace' = 'outside';
  let searchLines: string[] = [];
  let replaceLines: string[] = [];
  let pendingFileName: string | undefined;
  let pendingExplanationLines: string[] = [];

  for (const line of lines) {
    if (mode === 'outside') {
      const searchStart = line.match(/^<<<<<<<\s*SEARCH(?:\s+(.*))?$/);
      if (searchStart) {
        const inlineTarget = searchStart[1]?.trim();
        if (inlineTarget && !pendingFileName) {
          pendingFileName = extractFileNameHint(inlineTarget) ?? inlineTarget;
        }
        mode = 'search';
        searchLines = [];
        replaceLines = [];
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }

      // Check code fence header for optional filename hint (` ```cpp:main.cpp `), do not include fence in explanation.
      if (trimmed.startsWith('```')) {
        const fenceHint = extractFileNameHint(trimmed);
        if (fenceHint) {
          pendingFileName = fenceHint;
        }
        continue;
      }

      const fileHint = extractFileNameHint(trimmed);
      if (fileHint) {
        pendingFileName = fileHint;
        // If the line was ONLY a file header (like "File: main.cpp" or "**main.cpp**" or "### main.cpp"), omit from explanation.
        const strippedHeader = trimmed
          .replace(/^(?:#{1,6}\s*|File:\s*|Path:\s*|\/\/\s*)/i, '')
          .replace(/[*`:]/g, '')
          .trim();
        if (strippedHeader === fileHint) {
          continue;
        }
      }

      const cleanExplanation = trimmed.replace(/^#{1,6}\s*/, '').trim();
      if (cleanExplanation) {
        pendingExplanationLines.push(cleanExplanation);
        if (pendingExplanationLines.length > 3) {
          pendingExplanationLines.shift();
        }
      }
    } else if (mode === 'search') {
      if (/^=======\s*$/.test(line)) {
        mode = 'replace';
        continue;
      }
      if (/^<<<<<<<\s*SEARCH(?:\s+.*)?$/.test(line)) {
        // Recover from an unclosed SEARCH block by starting fresh on the new block.
        searchLines = [];
        continue;
      }
      searchLines.push(line);
    } else {
      if (/^>>>>>>>\s*REPLACE\s*$/.test(line)) {
        const explanation = pendingExplanationLines.join(' ').trim();
        const block: SearchReplaceBlock = {
          search: searchLines.join('\n'),
          replace: replaceLines.join('\n'),
        };
        if (pendingFileName) {
          block.fileName = pendingFileName;
        }
        if (explanation) {
          block.explanation = explanation;
        }
        blocks.push(block);

        mode = 'outside';
        searchLines = [];
        replaceLines = [];
        pendingFileName = undefined;
        pendingExplanationLines = [];
        continue;
      }
      replaceLines.push(line);
    }
  }

  return blocks;
}

function findAllOccurrences(haystack: string, needle: string): number[] {
  const indices: number[] = [];
  if (!needle) return indices;
  let pos = haystack.indexOf(needle, 0);
  while (pos !== -1) {
    indices.push(pos);
    pos = haystack.indexOf(needle, pos + 1);
  }
  return indices;
}

function normalizeToLfWithOffsetMap(text: string): { normalized: string; offsetMap: number[] } {
  const offsetMap: number[] = [];
  let normalized = '';

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\r' && text[i + 1] === '\n') {
      offsetMap.push(i);
      normalized += '\n';
      i += 1; // skip the '\n' part of '\r\n'
    } else {
      offsetMap.push(i);
      normalized += ch;
    }
  }
  // Sentinel for end-of-string slicing
  offsetMap.push(text.length);

  return { normalized, offsetMap };
}

function computeLineRange(content: string, startOffset: number, matchedText: string): {
  startLine: number;
  endLine: number;
} {
  let startLine = 1;
  for (let i = 0; i < startOffset; i++) {
    if (content[i] === '\n') {
      startLine += 1;
    }
  }

  const normalizedMatch = matchedText.replace(/\r\n/g, '\n');
  const effectiveMatch = normalizedMatch.endsWith('\n')
    ? normalizedMatch.slice(0, -1)
    : normalizedMatch;
  const lineCount = effectiveMatch.length === 0 ? 1 : effectiveMatch.split('\n').length;
  const endLine = startLine + lineCount - 1;

  return { startLine, endLine };
}

function adaptLineEndings(replacement: string, targetContent: string): string {
  const crlfMatches = targetContent.match(/\r\n/g)?.length ?? 0;
  const lfMatches = targetContent.match(/\n/g)?.length ?? 0;
  const usesPureCrlf = crlfMatches > 0 && crlfMatches === lfMatches;
  const norm = replacement.replace(/\r\n/g, '\n');
  return usesPureCrlf ? norm.replace(/\n/g, '\r\n') : norm;
}

/**
 * Verifies SHA-256 `baseHash`, checks non-empty unique match (handling unambiguous `\r\n` vs `\n`),
 * and applies the replacement without mutating outside the matched span.
 */
export async function applySearchReplacePatch(
  currentContent: string,
  patch: { baseHash: string; searchBlock: string; replaceBlock: string }
): Promise<SearchReplaceApplyResult> {
  const currentHash = await computeSha256(currentContent);
  if (currentHash !== patch.baseHash) {
    return {
      success: false,
      reason: 'hash_mismatch',
      error: `File changed since patch was generated (expected ${patch.baseHash.slice(0, 8)}, got ${currentHash.slice(0, 8)}).`,
    };
  }

  if (!patch.searchBlock || patch.searchBlock.trim().length === 0) {
    return {
      success: false,
      reason: 'empty_search',
      error: 'Search block cannot be empty.',
    };
  }

  // 1. Exact byte-for-byte match attempt
  const exactMatches = findAllOccurrences(currentContent, patch.searchBlock);
  if (exactMatches.length > 1) {
    return {
      success: false,
      reason: 'ambiguous_match',
      error: `Search block matched ${exactMatches.length} locations; more context lines are required.`,
    };
  }

  if (exactMatches.length === 1) {
    const startOffset = exactMatches[0];
    const endOffset = startOffset + patch.searchBlock.length;
    const replacement = adaptLineEndings(patch.replaceBlock, currentContent);
    const updatedContent =
      currentContent.slice(0, startOffset) + replacement + currentContent.slice(endOffset);
    const { startLine, endLine } = computeLineRange(
      currentContent,
      startOffset,
      patch.searchBlock
    );

    return {
      success: true,
      updatedContent,
      startLine,
      endLine,
    };
  }

  // 2. Unambiguous CRLF/LF normalized match attempt
  const { normalized: normContent, offsetMap } = normalizeToLfWithOffsetMap(currentContent);
  const normSearch = patch.searchBlock.replace(/\r\n/g, '\n');
  const normMatches = findAllOccurrences(normContent, normSearch);

  if (normMatches.length === 0) {
    return {
      success: false,
      reason: 'not_found',
      error: 'Search block was not found in the current file content.',
    };
  }

  if (normMatches.length > 1) {
    return {
      success: false,
      reason: 'ambiguous_match',
      error: `Search block matched ${normMatches.length} locations after line-ending normalization.`,
    };
  }

  const normStart = normMatches[0];
  const normEnd = normStart + normSearch.length;
  const origStart = offsetMap[normStart];
  const origEnd = offsetMap[normEnd];
  const matchedOriginal = currentContent.slice(origStart, origEnd);
  const replacement = adaptLineEndings(patch.replaceBlock, currentContent);
  const updatedContent =
    currentContent.slice(0, origStart) + replacement + currentContent.slice(origEnd);
  const { startLine, endLine } = computeLineRange(currentContent, origStart, matchedOriginal);

  return {
    success: true,
    updatedContent,
    startLine,
    endLine,
  };
}
