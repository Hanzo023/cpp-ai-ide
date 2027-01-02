import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  FORUM_CATEGORIES,
  FORUM_MAX_WRITE_PAYLOAD_BYTES,
  isValidForumCategory,
  validateCreateThreadInput,
} from '@shared/forum';
import { createForumService, type ForumActor } from '../../server/forum/forumService';
import {
  extractMarkdownHeadings,
  ForumMarkdown,
} from '../../src/components/forum/ForumMarkdown';
import { formatForumPostAsLabNote } from '../../src/components/forum/ForumThreadDetail';

const STUDENT: ForumActor = {
  authorId: 'u_student_4242',
  displayName: 'Sokha Chan',
  isOwner: false,
};

describe('study-notes forum category & service integration', () => {
  it('registers study-notes in FORUM_CATEGORIES and validates it via isValidForumCategory', () => {
    const meta = FORUM_CATEGORIES.find((c) => c.id === 'study-notes');
    expect(meta).toBeDefined();
    expect(meta?.label).toBe('Study Notes');
    expect(meta?.shortLabel).toBe('Notes');
    expect(meta?.description).toContain('Markdown study notes');

    expect(isValidForumCategory('study-notes')).toBe(true);
    expect(isValidForumCategory('unknown-category')).toBe(false);
    expect(FORUM_MAX_WRITE_PAYLOAD_BYTES).toBe(48 * 1024);
  });

  it('creates, counts, and filters study-notes threads while preserving XSS rejection', () => {
    const svc = createForumService({ seedIfEmpty: false, retentionSweepIntervalMs: 0 });
    try {
      const created = svc.createThread(
        {
          title: 'Lecture 4 Notes: Dijkstra & Priority Queues',
          body: [
            '# Dijkstra Shortest Path',
            '',
            '> Works only when all edge weights are non-negative.',
            '> — *clrs_ch24.pdf, p.12*',
            '',
            '- [x] Review `std::priority_queue` min-heap comparator',
            '- [ ] Benchmark on 10^5 vertices',
          ].join('\n'),
          category: 'study-notes',
          tags: ['graphs', 'dijkstra'],
          snippet: {
            fileName: 'dijkstra.cpp',
            language: 'cpp',
            code: '#include <queue>\n#include <vector>\nint main() { return 0; }',
          },
        },
        STUDENT
      );

      expect(created.ok).toBe(true);
      if (!created.ok) return;
      expect(created.data.category).toBe('study-notes');

      const listed = svc.listThreads({ category: 'study-notes' }, STUDENT);
      expect(listed.total).toBe(1);
      expect(listed.threads[0].id).toBe(created.data.id);
      expect(listed.categoryCounts['study-notes']).toBe(1);

      // XSS payload inside study-notes must still be rejected
      const xssAttempt = validateCreateThreadInput({
        title: 'Study notes XSS check',
        body: 'Check [evil](javascript:alert(1)) or <script>alert(1)</script>',
        category: 'study-notes',
      });
      expect(xssAttempt.ok).toBe(false);
    } finally {
      svc.dispose();
    }
  });
});

describe('extractMarkdownHeadings', () => {
  it('extracts H1-H4 headings with deterministic unique IDs and skips fenced code blocks', () => {
    const markdown = [
      '# Graph Algorithms',
      '',
      'Intro paragraph.',
      '',
      '## **Shortest** Paths & `BFS`',
      '```python',
      '# This is a Python comment, NOT a heading',
      '## Another comment inside code',
      '```',
      '',
      '### Complexity',
      '### Complexity',
      '#### Edge Cases [ref](https://example.com)',
      '# មេរៀនទី ១',
    ].join('\n');

    const headings = extractMarkdownHeadings(markdown);
    expect(headings).toEqual([
      { level: 1, text: 'Graph Algorithms', id: 'heading-graph-algorithms-0' },
      { level: 2, text: 'Shortest Paths & BFS', id: 'heading-shortest-paths-bfs-1' },
      { level: 3, text: 'Complexity', id: 'heading-complexity-2' },
      { level: 3, text: 'Complexity', id: 'heading-complexity-3' },
      { level: 4, text: 'Edge Cases ref', id: 'heading-edge-cases-ref-4' },
      { level: 1, text: 'មេរៀនទី ១', id: 'heading-section-5' },
    ]);
  });
});

describe('ForumMarkdown enhanced rendering & XSS safety', () => {
  it('renders H1 headings with matching TOC anchor IDs, GFM tables, checkboxes, and horizontal rules', () => {
    const markdown = [
      '# Sorting Cheat Sheet',
      '',
      '| Algorithm | Time | Space |',
      '| :--- | :---: | ---: |',
      '| **Merge Sort** | `O(n log n)` | `O(n)` |',
      '| Quick Sort \\| avg | `O(n log n)` | `O(log n)` |',
      '',
      '---',
      '',
      '- [x] Implement merge sort in C++20',
      '- [ ] Add unit tests for empty input',
      '',
      '```cpp',
      '#include <iostream>',
      'int main() { std::cout << "ok\\n"; }',
      '```',
    ].join('\n');

    const headings = extractMarkdownHeadings(markdown);
    expect(headings).toEqual([
      { level: 1, text: 'Sorting Cheat Sheet', id: 'heading-sorting-cheat-sheet-0' },
    ]);

    const html = renderToStaticMarkup(
      React.createElement(ForumMarkdown, {
        content: markdown,
        variant: 'editorial',
        fontFamily: 'serif',
        onOpenSnippet: () => {},
      })
    );

    // Editorial variant styling + serif option
    expect(html).toContain('max-w-[65ch]');
    expect(html).toContain('text-[15px]');
    expect(html).toContain('leading-[1.75]');
    expect(html).toContain('font-serif');

    // H1 anchor ID matches extractMarkdownHeadings
    expect(html).toContain('<h1 id="heading-sorting-cheat-sheet-0"');

    // GFM Table + alignment + escaped pipe + horizontal scroll container
    expect(html).toContain('<table');
    expect(html).toContain('overflow-x-auto');
    expect(html).toContain('text-left');
    expect(html).toContain('text-center');
    expect(html).toContain('text-right');
    expect(html).toContain('<strong>Merge Sort</strong>'.replace('<strong', '<strong class="font-semibold text-[var(--text-primary)]"'));
    expect(html).toContain('Quick Sort | avg');

    // Horizontal rule
    expect(html).toContain('<hr');

    // Task checkboxes
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('aria-label="Completed task"');
    expect(html).toContain('aria-label="Incomplete task"');
    expect(html).toContain('checked=""');

    // Runnable snippet card preserves Open in IDE button
    expect(html).toContain('data-testid="forum-snippet-card"');
    expect(html).toContain('data-testid="forum-open-snippet-btn"');
    expect(html).toContain('Open in IDE');
  });

  it('defaults to forum variant without editorial 65ch/serif changes', () => {
    const html = renderToStaticMarkup(
      React.createElement(ForumMarkdown, {
        content: 'Plain forum paragraph with `std::vector<int>`.',
      })
    );
    expect(html).toContain('text-[14.5px]');
    expect(html).toContain('max-w-[68ch]');
    expect(html).not.toContain('font-serif');
  });

  it('rejects javascript:, vbscript:, and data: links everywhere and escapes raw HTML tags', () => {
    const unsafeMarkdown = [
      '# Title [bad](javascript:alert(1))',
      '',
      'Prose [js](javascript:alert(1)) [vb](vbscript:msgbox(1)) [data](data:text/html,<script>alert(1)</script>) and [good](https://cppreference.com).',
      '',
      '| Link | Status |',
      '| --- | --- |',
      '| [evil](javascript:void(0)) | <img src=x onerror=alert(1)> |',
      '',
      '- [ ] Check [xss](javascript:alert(2)) and <script>alert(3)</script>',
    ].join('\n');

    const html = renderToStaticMarkup(
      React.createElement(ForumMarkdown, { content: unsafeMarkdown })
    );

    // Must never emit an anchor href with javascript:, vbscript:, or data:
    expect(html).not.toMatch(/href\s*=\s*"(?:javascript|vbscript|data):/i);
    // Must never emit raw <script> or <img> HTML elements
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    // Raw angle brackets are escaped as text
    expect(html).toContain('&lt;script&gt;alert(3)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    // Safe HTTPS link IS rendered cleanly with noopener noreferrer
    expect(html).toContain('href="https://cppreference.com"');
    expect(html).toContain('rel="noopener noreferrer"');
  });
});

describe('formatForumPostAsLabNote', () => {
  it('formats thread OP and accepted replies cleanly with fenced snippets', () => {
    const opNote = formatForumPostAsLabNote({
      threadTitle: 'Binary Search Invariants',
      categoryLabel: 'Study Notes',
      authorName: 'Dara Sok',
      body: 'Always keep `[lo, hi)` half-open to avoid infinite loops.',
      snippet: {
        fileName: 'bsearch.cpp',
        language: 'cpp',
        code: 'int mid = lo + (hi - lo) / 2;',
      },
      isReply: false,
    });

    expect(opNote.title).toBe('Binary Search Invariants');
    expect(opNote.sourceLabel).toBe('Forum thread · Dara Sok');
    expect(opNote.markdown).toContain('## Binary Search Invariants');
    expect(opNote.markdown).toContain('*Saved from Community Forum (Study Notes) — by Dara Sok*');
    expect(opNote.markdown).toContain('**File:** `bsearch.cpp`');
    expect(opNote.markdown).toContain('```cpp\nint mid = lo + (hi - lo) / 2;\n```');

    const replyNote = formatForumPostAsLabNote({
      threadTitle: 'Binary Search Invariants',
      categoryLabel: 'Study Notes',
      authorName: 'Vannak',
      body: 'You can also use `std::lower_bound`.',
      snippet: null,
      isReply: true,
      isAccepted: true,
    });

    expect(replyNote.title).toBe('Binary Search Invariants — Reply by Vannak');
    expect(replyNote.sourceLabel).toBe('Forum reply · Vannak');
    expect(replyNote.markdown).toContain('### Re: Binary Search Invariants');
    expect(replyNote.markdown).toContain('(Accepted Answer)');
    expect(replyNote.markdown).not.toContain('```');
  });
});
