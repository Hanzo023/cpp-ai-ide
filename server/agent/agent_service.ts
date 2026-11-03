import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { SYSTEM_PROMPTS } from './prompts';
import { AIBugReport, AgentSettings, CompilerDiagnostic, LLMProvider } from '../../src/types';

export class AgentService {
  private anthropicClient: Anthropic | null = null;
  private geminiClient: GoogleGenerativeAI | null = null;

  constructor() {
    this.initClients();
  }

  private initClients(customKey?: string, provider?: LLMProvider) {
    const anthropicKey = customKey || process.env.ANTHROPIC_API_KEY;
    if (anthropicKey && (!provider || provider === 'anthropic')) {
      try {
        this.anthropicClient = new Anthropic({ apiKey: anthropicKey });
      } catch (err) {
        console.error('Failed to init Anthropic client:', err);
      }
    }

    const geminiKey = customKey || process.env.GEMINI_API_KEY;
    if (geminiKey && (!provider || provider === 'gemini')) {
      try {
        this.geminiClient = new GoogleGenerativeAI(geminiKey);
      } catch (err) {
        console.error('Failed to init Gemini client:', err);
      }
    }
  }

  public async analyzeCode(
    code: string,
    diagnostics: CompilerDiagnostic[] = [],
    astSummary: string = '',
    settings?: Partial<AgentSettings>
  ): Promise<AIBugReport[]> {
    const provider = settings?.provider || 'anthropic';
    const apiKey = settings?.apiKey;

    if (apiKey) {
      this.initClients(apiKey, provider);
    }

    // Try AI model first
    try {
      if (provider === 'anthropic' && (this.anthropicClient || process.env.ANTHROPIC_API_KEY)) {
        const client = this.anthropicClient || new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! });
        return await this.analyzeWithClaude(client, code, diagnostics, astSummary, settings?.model);
      } else if (provider === 'gemini' && (this.geminiClient || process.env.GEMINI_API_KEY)) {
        const client = this.geminiClient || new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
        return await this.analyzeWithGemini(client, code, diagnostics, astSummary, settings?.model);
      }
    } catch (err) {
      console.warn('AI provider call failed or unavailable, falling back to local heuristic inspector:', err);
    }

    // Fallback: Local rule-based introspective analyzer
    return this.runHeuristicAnalysis(code, diagnostics);
  }

  private async analyzeWithClaude(
    client: Anthropic,
    code: string,
    diagnostics: CompilerDiagnostic[],
    astSummary: string,
    model: string = 'claude-3-5-sonnet-latest'
  ): Promise<AIBugReport[]> {
    const prompt = `Here is the current C++ code:
\`\`\`cpp
${code}
\`\`\`

Compiler Diagnostics:
${JSON.stringify(diagnostics, null, 2)}

AST Summary:
${astSummary}

Spot any bugs, memory leaks, undefined behavior, or syntax errors. Return strictly valid JSON as instructed.`;

    const response = await client.messages.create({
      model: model || 'claude-3-5-sonnet-latest',
      max_tokens: 1500,
      system: SYSTEM_PROMPTS.CODE_DOCTOR_WATCHER,
      messages: [{ role: 'user', content: prompt }],
    });

    const text = response.content[0].type === 'text' ? response.content[0].text : '';
    return this.parseJSONBugReports(text, code);
  }

  private async analyzeWithGemini(
    client: GoogleGenerativeAI,
    code: string,
    diagnostics: CompilerDiagnostic[],
    astSummary: string,
    model: string = 'gemini-1.5-flash'
  ): Promise<AIBugReport[]> {
    const generativeModel = client.getGenerativeModel({
      model: model || 'gemini-1.5-flash',
      systemInstruction: SYSTEM_PROMPTS.CODE_DOCTOR_WATCHER,
      generationConfig: { responseMimeType: 'application/json' },
    });

    const prompt = `Code:
${code}

Compiler Diagnostics:
${JSON.stringify(diagnostics)}

AST Summary:
${astSummary}`;

    const res = await generativeModel.generateContent(prompt);
    const text = res.response.text();
    return this.parseJSONBugReports(text, code);
  }

  public async chat(
    messages: { role: 'user' | 'assistant'; content: string }[],
    code: string,
    diagnostics: CompilerDiagnostic[] = [],
    settings?: Partial<AgentSettings>
  ): Promise<string> {
    const provider = settings?.provider || 'anthropic';

    const systemContext = `${SYSTEM_PROMPTS.COPILOT_CHAT}

Active C++ Code in Editor:
\`\`\`cpp
${code}
\`\`\`

Current Compiler Diagnostics:
${diagnostics.map((d) => `[${d.severity.toUpperCase()}] Line ${d.line}, Col ${d.column}: ${d.message}`).join('\n') || 'None (Clean)'}
`;

    try {
      if (provider === 'anthropic' && (this.anthropicClient || process.env.ANTHROPIC_API_KEY)) {
        const client = this.anthropicClient || new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! });
        const res = await client.messages.create({
          model: settings?.model || 'claude-3-5-sonnet-latest',
          max_tokens: 2000,
          system: systemContext,
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
        });
        return res.content[0].type === 'text' ? res.content[0].text : '';
      }

      if (provider === 'gemini' && (this.geminiClient || process.env.GEMINI_API_KEY)) {
        const client = this.geminiClient || new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
        const generativeModel = client.getGenerativeModel({
          model: settings?.model || 'gemini-1.5-flash',
          systemInstruction: systemContext,
        });

        const contents = messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        }));

        const result = await generativeModel.generateContent({ contents });
        return result.response.text();
      }
    } catch (err: any) {
      return `AI Copilot response error: ${err.message || String(err)}. You can inspect local diagnostics and AST directly in the inspector tabs below.`;
    }

    return "No active AI API key found. Set your ANTHROPIC_API_KEY or GEMINI_API_KEY in settings or environment to enable AI Chat.";
  }

  private parseJSONBugReports(rawText: string, fullCode: string): AIBugReport[] {
    try {
      // Find JSON block if surrounded by markdown code fences
      let jsonStr = rawText.trim();
      if (jsonStr.startsWith('```json')) {
        jsonStr = jsonStr.slice(7);
      } else if (jsonStr.startsWith('```')) {
        jsonStr = jsonStr.slice(3);
      }
      if (jsonStr.endsWith('```')) {
        jsonStr = jsonStr.slice(0, -3);
      }

      const parsed = JSON.parse(jsonStr.trim());
      if (Array.isArray(parsed.reports)) {
        return parsed.reports.map((r: any, idx: number) => ({
          id: r.id || `bug-${Date.now()}-${idx}`,
          title: r.title || 'Code Anomaly Spotted',
          severity: r.severity || 'warning',
          lineStart: r.lineStart || 1,
          lineEnd: r.lineEnd || r.lineStart || 1,
          explanation: r.explanation || '',
          suggestion: r.suggestion || '',
          originalCode: r.originalCode || '',
          replacementCode: r.replacementCode || '',
        }));
      }
    } catch (e) {
      console.error('Failed to parse AI JSON response:', e, rawText);
    }
    return this.runHeuristicAnalysis(fullCode, []);
  }

  // Fast local offline heuristic anomaly detector
  private runHeuristicAnalysis(code: string, diagnostics: CompilerDiagnostic[]): AIBugReport[] {
    const reports: AIBugReport[] = [];
    const lines = code.split('\n');

    // 1. Check for compiler diagnostics and turn into actionable reports
    for (const diag of diagnostics) {
      if (diag.severity === 'error') {
        reports.push({
          id: `diag-${diag.line}-${diag.column}`,
          title: `Compiler Error: ${diag.ruleId || 'Syntax Issue'}`,
          severity: 'critical',
          lineStart: diag.line,
          lineEnd: diag.line,
          explanation: diag.message,
          suggestion: diag.suggestedFix || 'Fix syntax error on this line',
          originalCode: lines[diag.line - 1] || '',
          replacementCode: diag.suggestedFix ? diag.suggestedFix : undefined,
        });
      }
    }

    // 2. Check for dynamic memory leak: new int[...] without delete[]
    const newAllocMatch = code.match(/([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*new\s+([a-zA-Z0-9_]+)(\[.+?\])?/);
    if (newAllocMatch) {
      const varName = newAllocMatch[1];
      const isArray = Boolean(newAllocMatch[3]);
      const hasDelete = new RegExp(`delete\\s*(${isArray ? '\\[\\]\\s*' : ''})${varName}`).test(code);

      if (!hasDelete) {
        // Find line where new occurs
        let allocLine = 1;
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes(`new`) && lines[i].includes(varName)) {
            allocLine = i + 1;
            break;
          }
        }

        // Find return 0 line in main
        let returnLine = lines.length;
        for (let i = lines.length - 1; i >= 0; i--) {
          if (lines[i].includes('return')) {
            returnLine = i + 1;
            break;
          }
        }

        const fixLine = isArray ? `    delete[] ${varName};` : `    delete ${varName};`;

        reports.push({
          id: `leak-${varName}`,
          title: `Memory Leak: Unfreed '${varName}'`,
          severity: 'warning',
          lineStart: allocLine,
          lineEnd: returnLine,
          explanation: `Pointer '${varName}' was allocated with 'new${isArray ? '[]' : ''}' at line ${allocLine}, but never deallocated before the function exits.`,
          suggestion: `Add '${fixLine.trim()}' before returning.`,
          originalCode: lines[returnLine - 1],
          replacementCode: `${fixLine}\n${lines[returnLine - 1]}`,
        });
      }
    }

    // 3. Check for out-of-bounds array access: e.g. int arr[5]; ... arr[10] = ...
    const arrayDeclMatch = code.match(/int\s+([a-zA-Z_][a-zA-Z0-9_]*)\[(\d+)\]/);
    if (arrayDeclMatch) {
      const arrName = arrayDeclMatch[1];
      const arrSize = parseInt(arrayDeclMatch[2], 10);
      const accessRegex = new RegExp(`${arrName}\\[(\\d+)\\]`, 'g');
      let m: RegExpExecArray | null;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        while ((m = accessRegex.exec(line)) !== null) {
          const matchStart = m.index;
          // Check if this occurrence is preceded by a type declaration keyword
          const prefix = line.substring(Math.max(0, matchStart - 15), matchStart);
          if (/\b(int|float|double|char|bool|auto)\s+$/.test(prefix)) {
            continue;
          }

          const index = parseInt(m[1], 10);
          if (index >= arrSize) {
            reports.push({
              id: `oob-${arrName}-${i}`,
              title: `Buffer Overflow: Out-of-Bounds Index [${index}] on '${arrName}[${arrSize}]'`,
              severity: 'critical',
              lineStart: i + 1,
              lineEnd: i + 1,
              explanation: `Array '${arrName}' has size ${arrSize} (valid indices 0 to ${arrSize - 1}). Accessing index ${index} causes undefined memory behavior / corruption.`,
              suggestion: `Change index to within 0..${arrSize - 1}.`,
              originalCode: lines[i],
              replacementCode: lines[i].replace(`[${index}]`, `[${arrSize - 1}]`),
            });
          }
        }
      }
    }

    return reports;
  }
}
