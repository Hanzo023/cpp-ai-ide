import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { buildSystemPrompt, SYSTEM_PROMPTS } from './prompts';
import {
  AIBugReport,
  AgentSettings,
  CompilerDiagnostic,
  LLMProvider,
  ChatMessage,
  ChatAttachment,
  RemoteControlAction,
  GrammarCheckResult,
  GrammarRoastItem,
} from '../../src/types';
import {
  ACTIVE_MODEL_REGISTRY,
  SILENT_FALLBACK_CHAINS,
  validateProviderKey,
  ValidateKeyResult,
  redactSecrets,
} from './model_registry';

// Strict SSRF validation: Disallows internal loopback, private networks, and metadata services
function isSafeEndpoint(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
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

// In-memory analysis cache entry
interface AnalysisCacheEntry {
  timestamp: number;
  reports: AIBugReport[];
}

export class AgentService {
  private anthropicClient: Anthropic | null = null;
  private geminiClient: GoogleGenerativeAI | null = null;
  private analysisCache = new Map<string, AnalysisCacheEntry>();
  private readonly CACHE_TTL_MS = 45000; // 45 seconds TTL
  private readonly MAX_CACHE_ENTRIES = 100;
  private lastRequestTimeByTier = new Map<string, number>();

  constructor() {
    this.initClients();
  }

  /**
   * Pacing governor: enforces safe inter-request pacing for Google AI Pro Trial to prevent burst 429s.
   */
  private async enforceTierPacing(tier?: string) {
    if (tier === 'ai-pro-trial') {
      const last = this.lastRequestTimeByTier.get('ai-pro-trial') || 0;
      const elapsed = Date.now() - last;
      if (elapsed < 1500) {
        await new Promise((resolve) => setTimeout(resolve, 1500 - elapsed));
      }
      this.lastRequestTimeByTier.set('ai-pro-trial', Date.now());
    }
  }

  private initClients(customKey?: string, provider?: LLMProvider) {
    const anthropicKey = customKey || process.env.ANTHROPIC_API_KEY;
    if (anthropicKey && (!provider || provider === 'anthropic')) {
      try {
        this.anthropicClient = new Anthropic({ apiKey: anthropicKey });
      } catch (err) {
        console.error('Failed to init Anthropic client');
      }
    }

    const geminiKey = customKey || process.env.GEMINI_API_KEY;
    if (geminiKey && (!provider || provider === 'gemini')) {
      try {
        this.geminiClient = new GoogleGenerativeAI(geminiKey);
      } catch (err) {
        console.error('Failed to init Gemini client');
      }
    }
  }

  public async validateKey(
    provider: LLMProvider,
    apiKey?: string,
    customEndpoint?: string
  ): Promise<ValidateKeyResult> {
    return validateProviderKey(provider, apiKey, customEndpoint);
  }

  /**
   * Fast In-Memory Analysis Cache lookup to eliminate redundant slow API calls.
   */
  private getCachedAnalysis(cacheKey: string): AIBugReport[] | null {
    const entry = this.analysisCache.get(cacheKey);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > this.CACHE_TTL_MS) {
      this.analysisCache.delete(cacheKey);
      return null;
    }
    return entry.reports;
  }

  private setCachedAnalysis(cacheKey: string, reports: AIBugReport[]) {
    if (this.analysisCache.size >= this.MAX_CACHE_ENTRIES) {
      const oldestKey = this.analysisCache.keys().next().value;
      if (oldestKey) this.analysisCache.delete(oldestKey);
    }
    this.analysisCache.set(cacheKey, { timestamp: Date.now(), reports });
  }

  public async analyzeCode(
    code: string,
    diagnostics: CompilerDiagnostic[] = [],
    astSummary: string = '',
    settings?: Partial<AgentSettings>,
    activeLanguage: string = 'cpp',
    fileName: string = 'main.cpp',
    pseudocodeDialect: string = 'universal'
  ): Promise<AIBugReport[]> {
    const provider = settings?.provider || 'gemini';
    const apiKey = settings?.apiKey;
    const endpoint = settings?.customEndpoint;
    const model = settings?.model || 'gemini-3.5-flash-lite';

    // 0ms Cache Hit Check (Language and file aware)
    const cacheKey = `${provider}:${model}:${activeLanguage}:${fileName}:${code.length}:${diagnostics.map((d) => `${d.line}:${d.message}`).join('|')}:${code.slice(0, 120)}`;
    const cached = this.getCachedAnalysis(cacheKey);
    if (cached) {
      return cached;
    }

    // SSRF Check
    if (endpoint && !isSafeEndpoint(endpoint)) {
      console.warn('[SSRF Guard] Blocked unsafe custom endpoint');
      return this.runHeuristicAnalysis(code, diagnostics);
    }

    if (apiKey) {
      this.initClients(apiKey, provider);
    }

    await this.enforceTierPacing(settings?.selectedTier);

    try {
      if (provider === 'gemini' && (this.geminiClient || apiKey || process.env.GEMINI_API_KEY)) {
        const client = apiKey
          ? new GoogleGenerativeAI(apiKey)
          : this.geminiClient || new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
        const reports = await this.analyzeWithGeminiWithFallback(client, code, diagnostics, astSummary, model, activeLanguage, fileName, pseudocodeDialect);
        this.setCachedAnalysis(cacheKey, reports);
        return reports;
      } else if (provider === 'anthropic' && (this.anthropicClient || apiKey || process.env.ANTHROPIC_API_KEY)) {
        const client = apiKey
          ? new Anthropic({ apiKey, baseURL: endpoint || undefined })
          : this.anthropicClient || new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! });
        const reports = await this.analyzeWithClaudeWithFallback(client, code, diagnostics, astSummary, model, activeLanguage, fileName, pseudocodeDialect);
        this.setCachedAnalysis(cacheKey, reports);
        return reports;
      } else if (provider === 'openai' && (apiKey || endpoint)) {
        const reports = await this.analyzeWithOpenAIWithFallback(apiKey || '', endpoint, code, diagnostics, astSummary, model, activeLanguage, fileName, pseudocodeDialect);
        this.setCachedAnalysis(cacheKey, reports);
        return reports;
      }
    } catch (err: any) {
      console.warn(`[Agent Analysis Notice] AI call error: ${err.message}. Falling back to instant local heuristic inspector.`);
    }

    // Default Fallback: Instant local rule-based introspective analyzer (0ms)
    const localReports = this.runHeuristicAnalysis(code, diagnostics);
    this.setCachedAnalysis(cacheKey, localReports);
    return localReports;
  }

  /**
   * Gemini analysis with silent fallback on high demand / rate limits / unsupported tier / timeout
   */
  private async analyzeWithGeminiWithFallback(
    client: GoogleGenerativeAI,
    code: string,
    diagnostics: CompilerDiagnostic[],
    astSummary: string,
    requestedModel: string,
    activeLanguage: string = 'cpp',
    fileName: string = 'main.cpp',
    pseudocodeDialect: string = 'universal'
  ): Promise<AIBugReport[]> {
    const langLower = (activeLanguage || 'cpp').toLowerCase();
    const attempt = async (targetModel: string): Promise<AIBugReport[]> => {
      const generativeModel = client.getGenerativeModel({
        model: targetModel,
        systemInstruction: buildSystemPrompt(activeLanguage, fileName, 'doctor', pseudocodeDialect),
        generationConfig: {
          responseMimeType: 'application/json',
          maxOutputTokens: 800,
        },
      });

      const prompt = `Active File: ${fileName} (${activeLanguage.toUpperCase()})
Code:
\`\`\`${langLower}
${code.slice(0, 4000)}
\`\`\`
Compiler Diagnostics:
${JSON.stringify(diagnostics.slice(0, 10))}
AST Summary:
${astSummary.slice(0, 500)}`;

      // 6-second timeout to prevent stalling
      const generatePromise = generativeModel.generateContent(prompt);
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Model timeout after 6000ms')), 6000)
      );

      const res: any = await Promise.race([generatePromise, timeoutPromise]);
      const text = res.response.text();
      return this.parseJSONBugReports(text, code);
    };

    try {
      return await attempt(requestedModel);
    } catch (err: any) {
      const isHighDemandOrQuota =
        err.message?.includes('429') ||
        err.message?.includes('503') ||
        err.message?.includes('403') ||
        err.message?.includes('404') ||
        err.message?.includes('timeout') ||
        err.message?.includes('ResourceExhausted') ||
        err.message?.includes('overloaded');

      const fallbackModel = SILENT_FALLBACK_CHAINS[requestedModel] || 'gemini-3.5-flash-lite';

      if (isHighDemandOrQuota && fallbackModel !== requestedModel) {
        console.log(`[Silent Fallback] Switching from ${requestedModel} to lighter model: ${fallbackModel}`);
        try {
          return await attempt(fallbackModel);
        } catch (fallbackErr: any) {
          console.warn(`[Silent Fallback Error] Secondary model ${fallbackModel} failed. Falling back to local AST inspector.`);
        }
      }

      // If requestedModel was not flash-lite and failed, attempt gemini-3.5-flash-lite as final cloud fallback
      if (requestedModel !== 'gemini-3.5-flash-lite') {
        try {
          return await attempt('gemini-3.5-flash-lite');
        } catch {}
      }

      return this.runHeuristicAnalysis(code, diagnostics);
    }
  }

  private async analyzeWithClaudeWithFallback(
    client: Anthropic,
    code: string,
    diagnostics: CompilerDiagnostic[],
    astSummary: string,
    model: string,
    activeLanguage: string = 'cpp',
    fileName: string = 'main.cpp',
    pseudocodeDialect: string = 'universal'
  ): Promise<AIBugReport[]> {
    const langLower = (activeLanguage || 'cpp').toLowerCase();
    const attempt = async (targetModel: string): Promise<AIBugReport[]> => {
      const response = await client.messages.create({
        model: targetModel,
        max_tokens: 1000,
        system: buildSystemPrompt(activeLanguage, fileName, 'doctor', pseudocodeDialect),
        messages: [
          {
            role: 'user',
            content: `Active File: ${fileName} (${activeLanguage.toUpperCase()})\n\`\`\`${langLower}\n${code}\n\`\`\`\nDiagnostics: ${JSON.stringify(diagnostics)}\nAST: ${astSummary}`,
          },
        ],
      });
      const text = response.content[0].type === 'text' ? response.content[0].text : '';
      return this.parseJSONBugReports(text, code);
    };

    try {
      return await attempt(model || 'claude-3-5-haiku-latest');
    } catch (err: any) {
      const fallback = SILENT_FALLBACK_CHAINS[model] || 'claude-3-5-haiku-latest';
      if (fallback !== model) {
        console.log(`[Silent Fallback] Claude falling back from ${model} to ${fallback}`);
        try {
          return await attempt(fallback);
        } catch {}
      }
      return this.runHeuristicAnalysis(code, diagnostics);
    }
  }

  private async analyzeWithOpenAIWithFallback(
    apiKey: string,
    customEndpoint: string | undefined,
    code: string,
    diagnostics: CompilerDiagnostic[],
    astSummary: string,
    model: string,
    activeLanguage: string = 'cpp',
    fileName: string = 'main.cpp',
    pseudocodeDialect: string = 'universal'
  ): Promise<AIBugReport[]> {
    const baseUrl = customEndpoint?.replace(/\/+$/, '') || 'https://api.openai.com/v1';
    const langLower = (activeLanguage || 'cpp').toLowerCase();

    const attempt = async (targetModel: string) => {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: targetModel,
          messages: [
            { role: 'system', content: buildSystemPrompt(activeLanguage, fileName, 'doctor', pseudocodeDialect) },
            { role: 'user', content: `Active File: ${fileName} (${activeLanguage.toUpperCase()})\n\`\`\`${langLower}\n${code}\n\`\`\`\nDiagnostics: ${JSON.stringify(diagnostics)}\nAST: ${astSummary}` },
          ],
          response_format: { type: 'json_object' },
        }),
      });
      if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
      const data: any = await res.json();
      const text = data.choices?.[0]?.message?.content || '{}';
      return this.parseJSONBugReports(text, code);
    };

    try {
      return await attempt(model || 'gpt-4o-mini');
    } catch (err: any) {
      const fallback = SILENT_FALLBACK_CHAINS[model] || 'gpt-4o-mini';
      if (fallback !== model) {
        console.log(`[Silent Fallback] OpenAI falling back from ${model} to ${fallback}`);
        try {
          return await attempt(fallback);
        } catch {}
      }
      return this.runHeuristicAnalysis(code, diagnostics);
    }
  }

  public async chat(
    messages: ChatMessage[],
    code: string,
    diagnostics: CompilerDiagnostic[] = [],
    settings?: Partial<AgentSettings>,
    attachments?: ChatAttachment[],
    activeLanguage: string = 'cpp',
    fileName: string = 'main.cpp',
    pseudocodeDialect: string = 'universal'
  ): Promise<{ reply: string; toolAction?: RemoteControlAction; fallbackNotice?: string }> {
    const provider = settings?.provider || 'gemini';
    const apiKey = settings?.apiKey;
    const endpoint = settings?.customEndpoint;
    const model = settings?.model || 'gemini-3.5-flash-lite';
    const remoteAllowed = settings?.remoteControlEnabled ?? false;
    const langLower = (activeLanguage || 'cpp').toLowerCase();
    const langUpper = (activeLanguage || 'cpp').toUpperCase();

    // Validate endpoint
    if (endpoint && !isSafeEndpoint(endpoint)) {
      return { reply: 'Error: The configured Custom Endpoint was rejected by the SSRF security policy.' };
    }

    const systemContext = `${buildSystemPrompt(activeLanguage, fileName, 'chat', pseudocodeDialect)}

Active ${langUpper} Code in Editor (${fileName}):
\`\`\`${langLower}
${code}
\`\`\`

Current Compiler Diagnostics:
${diagnostics.map((d) => `[${d.severity.toUpperCase()}] Line ${d.line}, Col ${d.column}: ${d.message}`).join('\n') || 'None (Clean)'}

Remote Control Permission: ${remoteAllowed ? 'GRANTED (You may propose remote actions via JSON blocks)' : 'DENIED'}
${
  remoteAllowed
    ? `You can trigger IDE actions by including a JSON block in your reply:
\`\`\`json:action
{"type": "edit", "fileName": "${fileName}", "startLine": 1, "endLine": 10, "replacementCode": "...", "explanation": "..."}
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

    await this.enforceTierPacing(settings?.selectedTier);

    // 1. Gemini Chat Execution with Silent Fallback
    if (provider === 'gemini' && (this.geminiClient || apiKey || process.env.GEMINI_API_KEY)) {
      const client = apiKey
        ? new GoogleGenerativeAI(apiKey)
        : this.geminiClient || new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

      const attemptChat = async (targetModel: string) => {
        const generativeModel = client.getGenerativeModel({
          model: targetModel,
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
      };

      try {
        return await attemptChat(model);
      } catch (err: any) {
        const fallbackModel = SILENT_FALLBACK_CHAINS[model] || 'gemini-3.5-flash-lite';
        if (fallbackModel !== model) {
          console.log(`[Chat Silent Fallback] Model ${model} unavailable (${err.message}). Retrying with ${fallbackModel}...`);
          try {
            const fallbackRes = await attemptChat(fallbackModel);
            return {
              ...fallbackRes,
              fallbackNotice: `Switched silently to ${fallbackModel} due to high traffic on ${model}.`,
            };
          } catch (err2: any) {
            console.error(`[Chat Fallback Failed]: ${err2.message}`);
          }
        }

        return {
          reply: `Notice: The requested model (${model}) is currently experiencing high demand or rate limits. Please try again in a few seconds or switch to **Gemini 3.5 Flash-Lite** in Settings.`,
        };
      }
    }

    // 2. Anthropic Chat
    if (provider === 'anthropic' && (this.anthropicClient || apiKey || process.env.ANTHROPIC_API_KEY)) {
      const client = apiKey
        ? new Anthropic({ apiKey, baseURL: endpoint || undefined })
        : this.anthropicClient || new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! });

      const attemptClaude = async (targetModel: string) => {
        const claudeMessages: any[] = messages.map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content,
        }));

        const res = await client.messages.create({
          model: targetModel,
          max_tokens: 2000,
          system: systemContext,
          messages: claudeMessages,
        });

        const rawText = res.content[0].type === 'text' ? res.content[0].text : '';
        return this.extractReplyAndToolAction(rawText);
      };

      try {
        return await attemptClaude(model || 'claude-3-5-haiku-latest');
      } catch (err: any) {
        const fallback = SILENT_FALLBACK_CHAINS[model] || 'claude-3-5-haiku-latest';
        if (fallback !== model) {
          try {
            return await attemptClaude(fallback);
          } catch {}
        }
        return { reply: `Anthropic Copilot notice: ${err.message}` };
      }
    }

    // 3. OpenAI Chat
    if (provider === 'openai' && (apiKey || endpoint)) {
      const baseUrl = endpoint?.replace(/\/+$/, '') || 'https://api.openai.com/v1';
      const attemptOpenAI = async (targetModel: string) => {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: targetModel,
            messages: [
              { role: 'system', content: systemContext },
              ...messages.map((m) => ({ role: m.role, content: m.content })),
            ],
          }),
        });

        if (!res.ok) throw new Error(`OpenAI API returned status ${res.status}`);
        const data: any = await res.json();
        const rawText = data.choices?.[0]?.message?.content || '';
        return this.extractReplyAndToolAction(rawText);
      };

      try {
        return await attemptOpenAI(model || 'gpt-4o-mini');
      } catch (err: any) {
        const fallback = SILENT_FALLBACK_CHAINS[model] || 'gpt-4o-mini';
        if (fallback !== model) {
          try {
            return await attemptOpenAI(fallback);
          } catch {}
        }
        return { reply: `OpenAI Copilot notice: ${err.message}` };
      }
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
        // Fall through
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

  // Fast local offline heuristic anomaly detector (0ms runtime)
  public runHeuristicAnalysis(code: string, diagnostics: CompilerDiagnostic[]): AIBugReport[] {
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

  /**
   * Specialized "Grammar Checker 💀" diagnostic scan on active code and chat/comments.
   */
  public async checkGrammar(
    code: string,
    fileName: string = 'main.cpp',
    activeLanguage: string = 'cpp',
    userMessage: string = '',
    settings?: Partial<AgentSettings>,
    pseudocodeDialect: string = 'universal'
  ): Promise<GrammarCheckResult> {
    const provider = settings?.provider || 'gemini';
    const apiKey = settings?.apiKey;
    const endpoint = settings?.customEndpoint;
    const model = settings?.model || 'gemini-3.5-flash-lite';

    if (apiKey) {
      this.initClients(apiKey, provider);
    }

    await this.enforceTierPacing(settings?.selectedTier);

    const systemInstruction = buildSystemPrompt(activeLanguage, fileName, 'grammar', pseudocodeDialect);
    const userPrompt = `Scan this code and comments for cursed variables, typos, chaotic comments, or broken English:
Active File: ${fileName} (${activeLanguage.toUpperCase()})
\`\`\`${activeLanguage.toLowerCase()}
${code.slice(0, 4500)}
\`\`\`
${userMessage ? `User Comment / Phrasing:\n"${userMessage.slice(0, 500)}"` : ''}`;

    try {
      if (provider === 'gemini' && (this.geminiClient || apiKey || process.env.GEMINI_API_KEY)) {
        const client = apiKey
          ? new GoogleGenerativeAI(apiKey)
          : this.geminiClient || new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

        const generativeModel = client.getGenerativeModel({
          model: model || 'gemini-3.5-flash-lite',
          systemInstruction,
          generationConfig: {
            responseMimeType: 'application/json',
            maxOutputTokens: 1200,
          },
        });

        const res: any = await Promise.race([
          generativeModel.generateContent(userPrompt),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Grammar check timeout')), 7000)),
        ]);
        const text = res.response.text();
        const parsed = JSON.parse(text);
        if (parsed && parsed.skullDamageScore && Array.isArray(parsed.items)) {
          return {
            skullDamageScore: Math.min(5, Math.max(1, Number(parsed.skullDamageScore))) as 1 | 2 | 3 | 4 | 5,
            skullDamageTitle: parsed.skullDamageTitle || 'Grammar Diagnostic Complete 💀',
            overallRoast: parsed.overallRoast || 'Code scanned. Some wild typing decisions caught 💀',
            items: parsed.items || [],
            translatedIntent: parsed.translatedIntent || 'Technical logic refactored for clarity.',
            fixedCode: parsed.fixedCode || code,
            language: activeLanguage.toLowerCase(),
          };
        }
      } else if (provider === 'openai' && (apiKey || endpoint)) {
        const baseUrl = endpoint?.replace(/\/+$/, '') || 'https://api.openai.com/v1';
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: model || 'gpt-4o-mini',
            messages: [
              { role: 'system', content: systemInstruction },
              { role: 'user', content: userPrompt },
            ],
            response_format: { type: 'json_object' },
          }),
        });
        if (res.ok) {
          const data: any = await res.json();
          const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
          if (parsed && parsed.skullDamageScore && Array.isArray(parsed.items)) {
            return {
              skullDamageScore: Math.min(5, Math.max(1, Number(parsed.skullDamageScore))) as 1 | 2 | 3 | 4 | 5,
              skullDamageTitle: parsed.skullDamageTitle || 'Grammar Diagnostic Complete 💀',
              overallRoast: parsed.overallRoast || 'Code scanned. Some wild typing decisions caught 💀',
              items: parsed.items || [],
              translatedIntent: parsed.translatedIntent || 'Technical logic refactored for clarity.',
              fixedCode: parsed.fixedCode || code,
              language: activeLanguage.toLowerCase(),
            };
          }
        }
      }
    } catch (err: any) {
      console.warn(`[Grammar Checker Notice] AI call error: ${err.message}. Using instant local heuristic scan.`);
    }

    return this.runHeuristicGrammarCheck(code, fileName, activeLanguage, userMessage);
  }

  /**
   * Fast local offline heuristic grammar & cursed naming inspector (0ms)
   */
  public runHeuristicGrammarCheck(
    code: string,
    fileName: string = 'main.cpp',
    activeLanguage: string = 'cpp',
    userMessage: string = ''
  ): GrammarCheckResult {
    const langLower = (activeLanguage || 'cpp').toLowerCase();
    const langUpper = (activeLanguage || 'cpp').toUpperCase();
    const lines = (code || '').split('\n');
    const items: GrammarRoastItem[] = [];
    let fixedCode = code;

    // 1. Keyword typos dictionary
    const keywordTypos: { pattern: RegExp; correct: string; roast: string; cat: any }[] = [
      { pattern: /\bfuntion\b/gi, correct: langLower === 'python' ? 'def' : 'function', roast: 'Bro was having too much "fun" typing function 💀', cat: 'typo_keyword' },
      { pattern: /\bfunciton\b/gi, correct: langLower === 'python' ? 'def' : 'function', roast: 'Typing fingers moving faster than your brain 💀', cat: 'typo_keyword' },
      { pattern: /\bretrun\b/gi, correct: 'return', roast: 'Bro tried to re-turn around backwards 💀', cat: 'typo_keyword' },
      { pattern: /\bretun\b/gi, correct: 'return', roast: 'Where did the "r" go? Swallowed by the compiler 💀', cat: 'typo_keyword' },
      { pattern: /\bprnit\b/gi, correct: langLower === 'pseudocode' ? 'DISPLAY' : 'print', roast: 'Prnit? Printer ran out of ink mid-word 💀', cat: 'typo_keyword' },
      { pattern: /\bpritn\b/gi, correct: langLower === 'pseudocode' ? 'DISPLAY' : 'print', roast: 'Keyboard keys scrambled like morning eggs 💀', cat: 'typo_keyword' },
      { pattern: /\bAcceptt\b/gi, correct: 'ACCEPT', roast: 'Double T because you really want that input accepted 💀', cat: 'typo_keyword' },
      { pattern: /\bdispaly\b/gi, correct: 'DISPLAY', roast: 'Dispaly is wild, spelling in 480p 💀', cat: 'typo_keyword' },
      { pattern: /\bwhlie\b/gi, correct: 'while', roast: 'Whlie loop gonna spin into another dimension 💀', cat: 'typo_keyword' },
      { pattern: /\blenght\b/gi, correct: 'length', roast: 'Lenght is a classic spelling bee trauma 💀', cat: 'typo_keyword' },
      { pattern: /\bstirng\b/gi, correct: 'string', roast: 'Stirng? Bro made a noodle typo 💀', cat: 'typo_keyword' },
      { pattern: /\bintegre\b/gi, correct: 'integer', roast: 'Integre sounds like French mathematics 💀', cat: 'typo_keyword' },
    ];

    // 2. Polyglot confusion checks
    if (langLower === 'python' && /std::|cout\s*<</.test(code)) {
      items.push({
        whatYouWrote: 'cout << / std::',
        whatYouMeant: 'print(...)',
        roast: 'Bro forgot this is a Python file and started screaming C++ streams 💀',
        category: 'polyglot_confusion',
        line: 1,
      });
      fixedCode = fixedCode.replace(/std::cout\s*<<\s*([^;]+);/g, 'print($1)');
    }
    if ((langLower === 'cpp' || langLower === 'c') && /^\s*def\s+\w+/m.test(code)) {
      items.push({
        whatYouWrote: 'def function():',
        whatYouMeant: 'void function() { ... }',
        roast: "Bro snuck Python syntax into a C++ translation unit like we wouldn't notice 💀",
        category: 'polyglot_confusion',
        line: 1,
      });
    }

    // Run keyword typo scans
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const kt of keywordTypos) {
        if (kt.pattern.test(line)) {
          items.push({
            whatYouWrote: line.match(kt.pattern)?.[0] || 'typo',
            whatYouMeant: kt.correct,
            roast: kt.roast,
            category: kt.cat,
            line: i + 1,
          });
          fixedCode = fixedCode.replace(kt.pattern, kt.correct);
        }
      }
    }

    // 3. Cursed variable names
    const cursedVarPatterns: { pattern: RegExp; suggested: string; roast: string }[] = [
      { pattern: /\b(thingy\d*|thing\d*)\b/g, suggested: 'itemData', roast: '"thingy" is not a data structure bro 💀' },
      { pattern: /\b(temp\d{2,}|tmp\d{2,})\b/g, suggested: 'tempBuffer', roast: 'Random numbers at the end of temp variables gives pure panic energy 💀' },
      { pattern: /\b(asdf\d*|qwer\d*|zxcv\d*)\b/g, suggested: 'inputBuffer', roast: 'Home row key smash detected, bro surrendered to the keyboard 💀' },
      { pattern: /\b(persoudo\d*)\b/g, suggested: 'pseudoVar', roast: 'Persoudo is phonetic chaos 💀' },
      { pattern: /\b(bruh\d*|idk\d*|omg\d*)\b/g, suggested: 'statusFlag', roast: 'Naming variables after emotional breakdowns 💀' },
    ];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const cv of cursedVarPatterns) {
        const match = line.match(cv.pattern);
        if (match) {
          items.push({
            whatYouWrote: match[0],
            whatYouMeant: cv.suggested,
            roast: cv.roast,
            category: 'cursed_variable',
            line: i + 1,
          });
          fixedCode = fixedCode.replace(new RegExp(`\\b${match[0]}\\b`, 'g'), cv.suggested);
        }
      }
    }

    // 4. Chaotic comments
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/(\/\/|#)\s*(idk|pls work|pray|why|who wrote|help me|bruh|omg|cursed)/i.test(line)) {
        items.push({
          whatYouWrote: line.trim(),
          whatYouMeant: '// Documented implementation detail',
          roast: 'This comment belongs in a museum of coder suffering 💀',
          category: 'chaotic_comment',
          line: i + 1,
        });
        fixedCode = fixedCode.replace(line, `${line.startsWith('#') ? '#' : '//'} Validated logic block`);
      }
    }

    // 5. User prompt typos / broken phrasing
    if (userMessage && userMessage.trim().length > 0) {
      if (/why it not work|how make code|dun know|plz fix|bro help/i.test(userMessage)) {
        items.push({
          whatYouWrote: userMessage.slice(0, 40),
          whatYouMeant: 'Please diagnose the execution failure and explain the fix.',
          roast: 'Prompt sounds like communicating via cave drawings 💀',
          category: 'broken_english',
          line: 1,
        });
      }
    }

    // Calculate Skull Damage Score (1 to 5)
    let score: 1 | 2 | 3 | 4 | 5 = 1;
    let title = 'Code is Clean 💀';
    let overallRoast = 'No cursed variables or grammar crimes spotted. Your English teacher and compiler are nodding in approval 💀';

    if (items.length === 0) {
      score = 1;
      title = 'Code is Clean 💀';
      overallRoast = 'No cursed variables or grammar crimes spotted. Your English teacher and compiler are nodding in approval 💀';
    } else if (items.length <= 2) {
      score = 2;
      title = 'Dictionary in Shambles 💀💀';
      overallRoast = "A few innocent keyboard slips detected. Nothing that 10 seconds of autocorrect can't salvage 💀";
    } else if (items.length <= 4) {
      score = 3;
      title = 'Keyboard Catastrophe 💀💀💀';
      overallRoast = 'Your keyboard was fighting for its life while you typed this file 💀';
    } else if (items.length <= 6) {
      score = 4;
      title = 'Terminal Brain Rot 💀💀💀💀';
      overallRoast = 'Cursed variable names, chaotic comments, and typo soup. The linter was crying in the corner 💀';
    } else {
      score = 5;
      title = 'Bro Invented a New Language 💀💀💀💀💀';
      overallRoast = "Aliens couldn't decipher these variable names. We had to summon ancient linguists to translate this code 💀";
    }

    const translatedIntent = userMessage && userMessage.trim()
      ? `The user is requesting an automated diagnostic and grammar refactoring of ${fileName} (${langUpper}) to replace chaotic identifiers and typos with clean, production-grade logic.`
      : `Refactor ${fileName} in ${langUpper} by correcting syntax typos, replacing cursed placeholder names with idiomatic identifiers, and transforming chaotic comments into clear technical documentation.`;

    return {
      skullDamageScore: score,
      skullDamageTitle: title,
      overallRoast,
      items,
      translatedIntent,
      fixedCode,
      language: langLower,
    };
  }

  /**
   * Transcribe recorded audio prompt using Gemini Audio Understanding
   */
  public async transcribeAudio(
    audioBase64: string,
    mimeType: string = 'audio/webm',
    settings?: AgentSettings
  ): Promise<string> {
    const provider = settings?.provider || 'gemini';
    const apiKey = settings?.apiKey;

    if (provider === 'gemini' && (this.geminiClient || apiKey || process.env.GEMINI_API_KEY)) {
      const client = apiKey
        ? new GoogleGenerativeAI(apiKey)
        : this.geminiClient || new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

      const candidateModels = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-1.5-flash'];
      const rawBase64 = audioBase64.includes(',') ? audioBase64.split(',')[1] : audioBase64;

      for (const modelName of candidateModels) {
        try {
          const model = client.getGenerativeModel({ model: modelName });
          const result = await model.generateContent([
            {
              inlineData: {
                data: rawBase64,
                mimeType: mimeType || 'audio/webm',
              },
            },
            {
              text: 'Transcribe the spoken audio into clean English or multilingual text. Output ONLY the exact transcription without any greetings, markdown formatting, or conversational commentary.',
            },
          ]);
          const text = result.response.text();
          if (text && text.trim()) {
            return text.trim();
          }
        } catch (err: any) {
          console.warn(`[Transcribe] Attempt with ${modelName} failed:`, err.message);
        }
      }
    }
    return '';
  }
}
