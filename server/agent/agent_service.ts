import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { SYSTEM_PROMPTS } from './prompts';
import {
  AIBugReport,
  AgentSettings,
  CompilerDiagnostic,
  LLMProvider,
  ChatMessage,
  ChatAttachment,
  RemoteControlAction,
} from '../../src/types';

// Strict SSRF validation: Disallows internal loopback, private networks, and metadata services
function isSafeEndpoint(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    // In production, force HTTPS
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname === '::1' ||
      hostname.startsWith('10.') ||
      hostname.startsWith('192.168.') ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(hostname) ||
      hostname.startsWith('169.254.')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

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
        // Redacted error log
        console.error('Failed to init Anthropic client');
      }
    }

    const geminiKey = customKey || process.env.GEMINI_API_KEY;
    if (geminiKey && (!provider || provider === 'gemini')) {
      try {
        this.geminiClient = new GoogleGenerativeAI(geminiKey);
      } catch (err) {
        // Redacted error log
        console.error('Failed to init Gemini client');
      }
    }
  }

  public async analyzeCode(
    code: string,
    diagnostics: CompilerDiagnostic[] = [],
    astSummary: string = '',
    settings?: Partial<AgentSettings>
  ): Promise<AIBugReport[]> {
    const provider = settings?.provider || 'gemini';
    const apiKey = settings?.apiKey;
    const endpoint = settings?.customEndpoint;

    // Validate custom endpoint against SSRF
    if (endpoint && !isSafeEndpoint(endpoint)) {
      console.warn('[SSRF Guard] Blocked unsafe custom endpoint');
      return this.runHeuristicAnalysis(code, diagnostics);
    }

    if (apiKey) {
      this.initClients(apiKey, provider);
    }

    try {
      if (provider === 'gemini' && (this.geminiClient || apiKey || process.env.GEMINI_API_KEY)) {
        const client = apiKey
          ? new GoogleGenerativeAI(apiKey)
          : this.geminiClient || new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
        return await this.analyzeWithGemini(client, code, diagnostics, astSummary, settings?.model, endpoint);
      } else if (provider === 'anthropic' && (this.anthropicClient || apiKey || process.env.ANTHROPIC_API_KEY)) {
        const client = apiKey
          ? new Anthropic({ apiKey, baseURL: endpoint || undefined })
          : this.anthropicClient || new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! });
        return await this.analyzeWithClaude(client, code, diagnostics, astSummary, settings?.model);
      } else if (provider === 'openai' && (apiKey || endpoint)) {
        return await this.analyzeWithOpenAI(apiKey || '', endpoint, code, diagnostics, astSummary, settings?.model);
      }
    } catch (err) {
      console.warn('AI provider call failed, falling back to local heuristic inspector');
    }

    // Default Fallback: Local rule-based introspective analyzer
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
    model: string = 'gemini-3.8-flash',
    customEndpoint?: string
  ): Promise<AIBugReport[]> {
    const generativeModel = client.getGenerativeModel({
      model: model || 'gemini-3.8-flash',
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

  private async analyzeWithOpenAI(
    apiKey: string,
    customEndpoint: string | undefined,
    code: string,
    diagnostics: CompilerDiagnostic[],
    astSummary: string,
    model: string = 'gpt-4o-mini'
  ): Promise<AIBugReport[]> {
    const baseUrl = customEndpoint?.replace(/\/+$/, '') || 'https://api.openai.com/v1';
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: SYSTEM_PROMPTS.CODE_DOCTOR_WATCHER },
          {
            role: 'user',
            content: `C++ Code:\n${code}\nDiagnostics: ${JSON.stringify(diagnostics)}\nAST: ${astSummary}`,
          },
        ],
        response_format: { type: 'json_object' },
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenAI API returned status ${res.status}`);
    }

    const data: any = await res.json();
    const text = data.choices?.[0]?.message?.content || '{}';
    return this.parseJSONBugReports(text, code);
  }

  public async chat(
    messages: ChatMessage[],
    code: string,
    diagnostics: CompilerDiagnostic[] = [],
    settings?: Partial<AgentSettings>,
    attachments?: ChatAttachment[]
  ): Promise<{ reply: string; toolAction?: RemoteControlAction }> {
    const provider = settings?.provider || 'gemini';
    const apiKey = settings?.apiKey;
    const endpoint = settings?.customEndpoint;
    const remoteAllowed = settings?.remoteControlEnabled ?? false;

    // Validate endpoint
    if (endpoint && !isSafeEndpoint(endpoint)) {
      return { reply: 'Error: The configured Custom Endpoint was rejected by the SSRF security policy.' };
    }

    const systemContext = `${SYSTEM_PROMPTS.COPILOT_CHAT}

Active C++ Code in Editor:
\`\`\`cpp
${code}
\`\`\`

Current Compiler Diagnostics:
${diagnostics.map((d) => `[${d.severity.toUpperCase()}] Line ${d.line}, Col ${d.column}: ${d.message}`).join('\n') || 'None (Clean)'}

Remote Control Permission: ${remoteAllowed ? 'GRANTED (You may propose remote actions via JSON blocks)' : 'DENIED'}
${
  remoteAllowed
    ? `You can trigger IDE actions by including a JSON block in your reply:
\`\`\`json:action
{"type": "edit", "fileName": "main.cpp", "startLine": 1, "endLine": 10, "replacementCode": "...", "explanation": "..."}
\`\`\`
or
\`\`\`json:action
{"type": "compile", "engineMode": "introspective", "stdinInput": ""}
\`\`\`
or
\`\`\`json:action
{"type": "switch_view", "panelName": "memory"}
\`\`\``
    : ''
}
`;

    try {
      if (provider === 'gemini' && (this.geminiClient || apiKey || process.env.GEMINI_API_KEY)) {
        const client = apiKey
          ? new GoogleGenerativeAI(apiKey)
          : this.geminiClient || new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
        const generativeModel = client.getGenerativeModel({
          model: settings?.model || 'gemini-3.8-flash',
          systemInstruction: systemContext,
        });

        // Format conversation turns with multimodal attachments
        const contents: any[] = [];
        for (const m of messages) {
          const parts: any[] = [{ text: m.content }];

          if (m.attachments && m.attachments.length > 0) {
            for (const att of m.attachments) {
              if (att.type.startsWith('image/')) {
                const base64Data = att.dataUrl.split(',')[1] || att.dataUrl;
                parts.push({
                  inlineData: {
                    mimeType: att.type,
                    data: base64Data,
                  },
                });
              } else {
                parts.push({ text: `\n[Attached File: ${att.name}]\n${att.dataUrl}` });
              }
            }
          }

          contents.push({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts,
          });
        }

        // Add any latest attachments to the prompt
        if (attachments && attachments.length > 0) {
          const lastTurn = contents[contents.length - 1];
          if (lastTurn && lastTurn.role === 'user') {
            for (const att of attachments) {
              if (att.type.startsWith('image/')) {
                const base64Data = att.dataUrl.split(',')[1] || att.dataUrl;
                lastTurn.parts.push({
                  inlineData: {
                    mimeType: att.type,
                    data: base64Data,
                  },
                });
              }
            }
          }
        }

        const result = await generativeModel.generateContent({ contents });
        const rawText = result.response.text();
        return this.extractReplyAndToolAction(rawText);
      }

      if (provider === 'anthropic' && (this.anthropicClient || apiKey || process.env.ANTHROPIC_API_KEY)) {
        const client = apiKey
          ? new Anthropic({ apiKey, baseURL: endpoint || undefined })
          : this.anthropicClient || new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! });

        const claudeMessages: any[] = messages.map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content,
        }));

        const res = await client.messages.create({
          model: settings?.model || 'claude-3-5-sonnet-latest',
          max_tokens: 2000,
          system: systemContext,
          messages: claudeMessages,
        });

        const rawText = res.content[0].type === 'text' ? res.content[0].text : '';
        return this.extractReplyAndToolAction(rawText);
      }

      if (provider === 'openai' && (apiKey || endpoint)) {
        const baseUrl = endpoint?.replace(/\/+$/, '') || 'https://api.openai.com/v1';
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: settings?.model || 'gpt-4o-mini',
            messages: [
              { role: 'system', content: systemContext },
              ...messages.map((m) => ({ role: m.role, content: m.content })),
            ],
          }),
        });

        if (!res.ok) {
          throw new Error(`OpenAI API returned status ${res.status}`);
        }

        const data: any = await res.json();
        const rawText = data.choices?.[0]?.message?.content || '';
        return this.extractReplyAndToolAction(rawText);
      }
    } catch (err: any) {
      return {
        reply: `AI Copilot connection note: ${err.message || 'Service offline'}. You can inspect local diagnostics and run the introspective VM below.`,
      };
    }

    return {
      reply: 'AI Chat is running in Offline Mode. Provide your Gemini or Claude API Key in Settings to enable real-time cloud reasoning.',
    };
  }

  private extractReplyAndToolAction(rawText: string): { reply: string; toolAction?: RemoteControlAction } {
    const actionMatch = rawText.match(/```json:action\s*([\s\S]*?)\s*```/);
    if (actionMatch) {
      try {
        const parsed = JSON.parse(actionMatch[1].trim());
        const cleanedReply = rawText.replace(/```json:action\s*[\s\S]*?\s*```/, '').trim();
        return {
          reply: cleanedReply,
          toolAction: parsed as RemoteControlAction,
        };
      } catch {
        // Failed to parse action block, return as plain text
      }
    }
    return { reply: rawText };
  }

  private parseJSONBugReports(rawText: string, fullCode: string): AIBugReport[] {
    try {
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
      // Fall through to heuristic analysis
    }
    return this.runHeuristicAnalysis(fullCode, []);
  }

  // Fast local offline heuristic anomaly detector
  private runHeuristicAnalysis(code: string, diagnostics: CompilerDiagnostic[]): AIBugReport[] {
    const reports: AIBugReport[] = [];
    const lines = code.split('\n');

    // 1. Compiler diagnostics to actionable reports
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

    // 2. Dynamic memory leak detection: new without delete
    const newAllocMatch = code.match(/([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*new\s+([a-zA-Z0-9_]+)(\[.+?\])?/);
    if (newAllocMatch) {
      const varName = newAllocMatch[1];
      const isArray = Boolean(newAllocMatch[3]);
      const hasDelete = new RegExp(`delete\\s*(${isArray ? '\\[\\]\\s*' : ''})${varName}`).test(code);

      if (!hasDelete) {
        let allocLine = 1;
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes(`new`) && lines[i].includes(varName)) {
            allocLine = i + 1;
            break;
          }
        }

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

    // 3. Out-of-bounds array access check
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
