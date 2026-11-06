import type { Monaco } from '@monaco-editor/react';
import { ProjectFile } from '../../types';

let isPseudocodeRegistered = false;
let completionDisposables: { dispose: () => void }[] = [];

/**
 * Registers the Custom Omni-Dialect Pseudocode Language in Monaco
 */
export function registerPseudocodeLanguage(monaco: Monaco) {
  if (isPseudocodeRegistered) return;
  isPseudocodeRegistered = true;

  monaco.languages.register({ id: 'pseudocode' });

  // 1. Language Configuration: brackets, comments, auto-closing
  monaco.languages.setLanguageConfiguration('pseudocode', {
    comments: {
      lineComment: '//',
      blockComment: ['/*', '*/'],
    },
    brackets: [
      ['{', '}'],
      ['[', ']'],
      ['(', ')'],
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
      { open: "'", close: "'" },
    ],
    surroundingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
      { open: "'", close: "'" },
    ],
  });

  // 2. Monarch Syntax Highlighting Tokens
  monaco.languages.setMonarchTokensProvider('pseudocode', {
    defaultToken: '',
    tokenPostfix: '.pseudo',
    ignoreCase: true,

    keywords: [
      'BEGIN',
      'END',
      'START',
      'STOP',
      'ALGORITHME',
      'DEBUT',
      'FIN',
      'VARIABLES',
      'VAR',
      'DECLARE',
      'AS',
      'ACCEPT',
      'INPUT',
      'READ',
      'GET',
      'OBTAIN',
      'LIRE',
      'SAISIR',
      'DISPLAY',
      'OUTPUT',
      'PRINT',
      'WRITE',
      'SHOW',
      'PUT',
      'AFFICHER',
      'ECRIRE',
      'IF',
      'THEN',
      'ELSE',
      'ENDIF',
      'FINSI',
      'WHILE',
      'DO',
      'ENDWHILE',
      'FINTANTQUE',
      'REPEAT',
      'UNTIL',
      'FOR',
      'TO',
      'STEP',
      'NEXT',
      'ENDFOR',
      'SET',
      'COMPUTE',
      'CALCULATE',
      'INITIALIZE',
      'AND',
      'OR',
      'NOT',
      'MOD',
      'DIV',
      'TRUE',
      'FALSE',
      'VRAI',
      'FAUX',
      'RETURN',
      'FUNCTION',
      'PROCEDURE',
    ],

    typeKeywords: [
      'INTEGER',
      'ENTIER',
      'REAL',
      'REEL',
      'FLOAT',
      'DOUBLE',
      'STRING',
      'CHAINE',
      'CHAR',
      'CARACTERE',
      'BOOLEAN',
      'BOOLEEN',
      'ARRAY',
      'TABLEAU',
    ],

    operators: [
      '=',
      '<-',
      '←',
      ':=',
      '+',
      '-',
      '*',
      '/',
      '^',
      '**',
      '==',
      '!=',
      '<>',
      '<',
      '<=',
      '>',
      '>=',
      '&',
    ],

    tokenizer: {
      root: [
        // Braced interpolated variable inside code: {var}
        [/\{[a-zA-Z0-9_]+\}/, 'variable.interpolated'],

        // Identifiers and Keywords
        [
          /[a-zA-Z_]\w*/,
          {
            cases: {
              '@keywords': 'keyword',
              '@typeKeywords': 'type',
              '@default': 'identifier',
            },
          },
        ],

        // Whitespace
        { include: '@whitespace' },

        // Delimiters and operators
        [/[{}()[\]]/, '@brackets'],
        [/<-|←|:=|==|!=|<>|<=|>=|[+\-*/%^=&]/, 'operator'],
        [/[,:;]/, 'delimiter'],

        // Numbers
        [/\d*\.\d+([eE][-+]?\d+)?/, 'number.float'],
        [/\d+/, 'number'],

        // Strings with {var} interpolation
        [/"([^"\\]|\\.)*"/, 'string'],
        [/'([^'\\]|\\.)*'/, 'string'],
      ],

      whitespace: [
        [/[ \t\r\n]+/, 'white'],
        [/\/\/.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
      ],

      comment: [
        [/[^/*]+/, 'comment'],
        [/\*\//, 'comment', '@pop'],
        [/[/*]/, 'comment'],
      ],
    },
  });

  // 3. Completion Items for Pseudocode Keywords & Snippets
  monaco.languages.registerCompletionItemProvider('pseudocode', {
    provideCompletionItems: (model, position) => {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      const suggestions = [
        {
          label: 'BEGIN...END',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'BEGIN\n    $0\nEND',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          documentation: 'Universal pseudocode main program wrapper',
          range,
        },
        {
          label: 'ACCEPT',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'ACCEPT ${1:varName}',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          documentation: 'Read value from user (Textbook / Universal)',
          range,
        },
        {
          label: 'DISPLAY {var}',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'DISPLAY "${1:Value is }: {${2:varName}}"',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          documentation: 'Display with interpolated {variable}',
          range,
        },
        {
          label: 'INPUT',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'INPUT "${1:Enter value: }", ${2:varName}',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          documentation: 'Input with prompt message',
          range,
        },
        {
          label: 'IF...THEN...ELSE...ENDIF',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'IF (${1:condition}) THEN\n    ${2:// code}\nELSE\n    ${3:// code}\nENDIF',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          documentation: 'Conditional statement block',
          range,
        },
        {
          label: 'WHILE...DO...ENDWHILE',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'WHILE (${1:condition}) DO\n    $0\nENDWHILE',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          documentation: 'While loop block',
          range,
        },
        {
          label: 'FOR...TO...NEXT',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'FOR ${1:i} = ${2:1} TO ${3:10}\n    $0\nNEXT ${1:i}',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          documentation: 'Iterative for loop block',
          range,
        },
        {
          label: 'DECLARE...AS',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'DECLARE ${1:name} : ${2:INTEGER}',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          documentation: 'Explicit variable type declaration',
          range,
        },
        {
          label: 'ALGORITHME...DEBUT...FIN',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'ALGORITHME ${1:NomAlgo}\nVARIABLES\n    ${2:x : Entier}\nDEBUT\n    $0\nFIN',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          documentation: 'Style Algorithme Francophone',
          range,
        },
      ];

      return { suggestions };
    },
  });
}

/**
 * Registers Cross-File Symbol and Header IntelliSense in Monaco
 */
export function registerCrossFileIntelliSense(
  monaco: Monaco,
  getFiles: () => ProjectFile[]
) {
  // Dispose previous providers to prevent duplication
  for (const d of completionDisposables) {
    try {
      d.dispose();
    } catch {}
  }
  completionDisposables = [];

  const languages = ['cpp', 'c', 'python', 'javascript', 'typescript', 'pseudocode', 'rust', 'go', 'java'];

  for (const lang of languages) {
    const disp = monaco.languages.registerCompletionItemProvider(lang, {
      triggerCharacters: ['"', '<', '.', ':', ' '],
      provideCompletionItems: (model, position) => {
        const lineContent = model.getLineContent(position.lineNumber);
        const textUntilPosition = lineContent.substring(0, position.column - 1);
        const files = getFiles();

        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };

        const suggestions: any[] = [];

        // 1. #include "..." Header File Suggestions
        if (
          (lang === 'cpp' || lang === 'c') &&
          /#[ \t]*include[ \t]*["'][^"']*$/.test(textUntilPosition)
        ) {
          for (const f of files) {
            const lower = f.name.toLowerCase();
            if (lower.endsWith('.h') || lower.endsWith('.hpp')) {
              suggestions.push({
                label: f.name,
                kind: monaco.languages.CompletionItemKind.File,
                detail: 'Workspace Header File',
                insertText: f.name + '"',
                documentation: `Include header "${f.name}" from workspace`,
                range,
              });
            }
          }
          return { suggestions };
        }

        // 2. Cross-File Symbol Indexing (Classes, Structs, Functions, Variables)
        for (const file of files) {
          // Parse companion files
          const content = file.content;
          if (!content) continue;

          // C/C++ Classes: class Foo { ... }
          const classMatches = content.matchAll(/\bclass\s+([a-zA-Z0-9_]+)\b/g);
          for (const match of classMatches) {
            suggestions.push({
              label: match[1],
              kind: monaco.languages.CompletionItemKind.Class,
              detail: `class ${match[1]} (from ${file.name})`,
              insertText: match[1],
              documentation: `Declared in ${file.name}`,
              range,
            });
          }

          // Structs: struct Bar { ... }
          const structMatches = content.matchAll(/\bstruct\s+([a-zA-Z0-9_]+)\b/g);
          for (const match of structMatches) {
            suggestions.push({
              label: match[1],
              kind: monaco.languages.CompletionItemKind.Struct,
              detail: `struct ${match[1]} (from ${file.name})`,
              insertText: match[1],
              documentation: `Declared in ${file.name}`,
              range,
            });
          }

          // Functions: void myFunc(...) or int calc(...)
          const fnMatches = content.matchAll(
            /\b(?:void|int|double|float|bool|string|auto|std::string)\s+([a-zA-Z0-9_]+)\s*\(([^)]*)\)/g
          );
          for (const match of fnMatches) {
            if (match[1] === 'main') continue;
            suggestions.push({
              label: match[1],
              kind: monaco.languages.CompletionItemKind.Function,
              detail: `${match[0]} (from ${file.name})`,
              insertText: `${match[1]}($0)`,
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              documentation: `Defined in ${file.name}`,
              range,
            });
          }

          // Python def / class
          if (file.name.endsWith('.py')) {
            const pyDefs = content.matchAll(/\bdef\s+([a-zA-Z0-9_]+)\s*\(([^)]*)\):/g);
            for (const match of pyDefs) {
              suggestions.push({
                label: match[1],
                kind: monaco.languages.CompletionItemKind.Function,
                detail: `def ${match[1]}(${match[2]}) (from ${file.name})`,
                insertText: `${match[1]}($0)`,
                insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                range,
              });
            }
          }
        }

        return { suggestions };
      },
    });

    completionDisposables.push(disp);
  }
}
