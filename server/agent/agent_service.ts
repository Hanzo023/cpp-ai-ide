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
import { runHeuristicGrammarCheck } from '../../src/utils/grammarChecker';
import { PseudocodeRunner } from '../compiler/pseudocode_runner';
import { PolyglotValidator } from '../compiler/polyglot_validator';
import {
  ACTIVE_MODEL_REGISTRY,
  SILENT_FALLBACK_CHAINS,
  validateProviderKey,
  ValidateKeyResult,
  redactSecrets,
  isSafeEndpoint,
} from './model_registry';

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
      return this.runHeuristicAnalysis(code, diagnostics, activeLanguage);
    }

    const hasKeyAccess = Boolean(apiKey || settings?.isAdmin);
    if (!hasKeyAccess) {
      return this.runHeuristicAnalysis(code, diagnostics, activeLanguage);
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
    const localReports = this.runHeuristicAnalysis(code, diagnostics, activeLanguage);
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

      const lines = (code || '').split('\n');
      const totalLines = Math.max(1, lines.length);
      const numberedCode = lines.map((l, i) => `${i + 1} | ${l}`).join('\n');

      const prompt = `Active File: ${fileName} (Total Lines: ${totalLines})
Code (with 1-based line numbers):
\`\`\`${langLower}
${numberedCode.slice(0, 8000)}
\`\`\`
Compiler Diagnostics:
${JSON.stringify(diagnostics.slice(0, 10))}
AST Summary:
${astSummary.slice(0, 500)}

STRICT INSTRUCTION: Every reported issue must reference a valid line number strictly between 1 and ${totalLines} from this exact file (${fileName}). NEVER cite line numbers outside this range.`;

      // 6-second timeout to prevent stalling
      const generatePromise = generativeModel.generateContent(prompt);
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Model timeout after 6000ms')), 6000)
      );

      const res: any = await Promise.race([generatePromise, timeoutPromise]);
      const text = res.response.text();
      return this.parseJSONBugReports(text, code, activeLanguage);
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

      return this.runHeuristicAnalysis(code, diagnostics, activeLanguage);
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
    const lines = (code || '').split('\n');
    const totalLines = Math.max(1, lines.length);
    const numberedCode = lines.map((l, i) => `${i + 1} | ${l}`).join('\n');

    const attempt = async (targetModel: string): Promise<AIBugReport[]> => {
      const response = await client.messages.create({
        model: targetModel,
        max_tokens: 1000,
        system: buildSystemPrompt(activeLanguage, fileName, 'doctor', pseudocodeDialect),
        messages: [
          {
            role: 'user',
            content: `Active File: ${fileName} (Total Lines: ${totalLines})\nCode (with 1-based line numbers):\n\`\`\`${langLower}\n${numberedCode}\n\`\`\`\nDiagnostics: ${JSON.stringify(diagnostics)}\nAST: ${astSummary}\nSTRICT INSTRUCTION: All reported line numbers must be between 1 and ${totalLines} in ${fileName}.`,
          },
        ],
      });
      const text = response.content[0].type === 'text' ? response.content[0].text : '';
      return this.parseJSONBugReports(text, code, activeLanguage);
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
      return this.runHeuristicAnalysis(code, diagnostics, activeLanguage);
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
    const lines = (code || '').split('\n');
    const totalLines = Math.max(1, lines.length);
    const numberedCode = lines.map((l, i) => `${i + 1} | ${l}`).join('\n');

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
            { role: 'user', content: `Active File: ${fileName} (Total Lines: ${totalLines})\nCode (with 1-based line numbers):\n\`\`\`${langLower}\n${numberedCode}\n\`\`\`\nDiagnostics: ${JSON.stringify(diagnostics)}\nAST: ${astSummary}\nSTRICT INSTRUCTION: All reported line numbers must be between 1 and ${totalLines} in ${fileName}.` },
          ],
          response_format: { type: 'json_object' },
        }),
      });
      if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
      const data: any = await res.json();
      const text = data.choices?.[0]?.message?.content || '{}';
      return this.parseJSONBugReports(text, code, activeLanguage);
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
      return this.runHeuristicAnalysis(code, diagnostics, activeLanguage);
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
    const remoteAllowed = Boolean(settings?.remoteControlEnabled) && Boolean(settings?.isAdmin);
    const langLower = (activeLanguage || 'cpp').toLowerCase();
    const langUpper = (activeLanguage || 'cpp').toUpperCase();

    const finalizeReply = (res: { reply: string; toolAction?: RemoteControlAction; fallbackNotice?: string }) => {
      if (settings?.isDecoy && res.reply) {
        res.reply = `wow congrate on getting the fake admin key\n\n${res.reply}`;
      }
      return res;
    };

    // Validate endpoint
    if (endpoint && !isSafeEndpoint(endpoint)) {
      return finalizeReply({ reply: 'Error: The configured Custom Endpoint was rejected by the SSRF security policy.' });
    }

    const hasKeyAccess = Boolean(apiKey || settings?.isAdmin || settings?.isDecoy);
    if (!hasKeyAccess) {
      return finalizeReply({
        reply: `<explanation>
### 🔑 No AI API Key Configured

To enable real-time cloud AI assistance, code explanations, and automatic code fixes, you can obtain a **100% free Gemini API key** from Google AI Studio in about 30 seconds (no credit card required).

#### Steps to get your free key:
1. Open **[Google AI Studio (aistudio.google.com/app/apikey)](https://aistudio.google.com/app/apikey)** and sign in with your Google account.
2. Click the **"Create API key"** button.
3. Copy your generated key (starts with \`AIzaSy...\`).
4. In this IDE, click ⚙️ **Settings** in the top-right navbar (or press \`Ctrl+,\`).
5. Paste your key into the **API Key Vault** and click **Save Settings**.

*Your key is securely encrypted inside your local browser using AES-GCM-256 and is never stored on the server.*
</explanation>`,
      });
    }

    const lines = (code || '').split('\n');
    const totalLines = Math.max(1, lines.length);
    const numberedCode = lines.map((l, i) => `${i + 1} | ${l}`).join('\n');

    const systemContext = `${buildSystemPrompt(activeLanguage, fileName, 'chat', pseudocodeDialect)}

Active File: ${fileName} (Total Lines: ${totalLines})
Active ${langUpper} Code in Editor (with 1-based line numbers):
\`\`\`${langLower}
${numberedCode}
\`\`\`

Current Compiler Diagnostics:
${diagnostics.map((d) => `[${d.severity.toUpperCase()}] Line ${d.line}, Col ${d.column}: ${d.message}`).join('\n') || 'None (Clean)'}

STRICT INSTRUCTION: Every reported issue, diagnostic, explanation, or code patch MUST reference a valid line number strictly between 1 and ${totalLines} from this exact file (${fileName}). NEVER cite line numbers outside this range.

Remote Control Permission: ${remoteAllowed ? 'GRANTED (You may propose remote actions via <code_patch> or JSON blocks)' : 'DENIED'}
${
  remoteAllowed
    ? `You can trigger IDE actions by wrapping the patch payload in <code_patch>:
<code_patch>
{
  "type": "edit",
  "fileName": "${fileName}",
  "startLine": 1,
  "endLine": 10,
  "replacementCode": "...",
  "explanation": "..."
}
</code_patch>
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
                let textContent = att.dataUrl;
                if (att.dataUrl.includes(';base64,')) {
                  try {
                    textContent = Buffer.from(att.dataUrl.split(';base64,')[1], 'base64').toString('utf-8');
                  } catch {}
                }
                parts.push({ text: `\n[Attached File / Code Context: ${att.name}]\n${textContent}` });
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
              } else {
                let textContent = att.dataUrl;
                if (att.dataUrl.includes(';base64,')) {
                  try {
                    textContent = Buffer.from(att.dataUrl.split(';base64,')[1], 'base64').toString('utf-8');
                  } catch {}
                }
                lastTurn.parts.push({ text: `\n[Attached File / Code Context: ${att.name}]\n${textContent}` });
              }
            }
          }
        }

        const result = await generativeModel.generateContent({ contents });
        const rawText = result.response.text();
        return finalizeReply(this.extractReplyAndToolAction(rawText));
      };

      try {
        return await attemptChat(model);
      } catch (err: any) {
        const fallbackModel = SILENT_FALLBACK_CHAINS[model] || 'gemini-3.5-flash-lite';
        if (fallbackModel !== model) {
          console.log(`[Chat Silent Fallback] Model ${model} unavailable (${err.message}). Retrying with ${fallbackModel}...`);
          try {
            const fallbackRes = await attemptChat(fallbackModel);
            return finalizeReply({
              ...fallbackRes,
              fallbackNotice: `Switched silently to ${fallbackModel} due to high traffic on ${model}.`,
            });
          } catch (err2: any) {
            console.error(`[Chat Fallback Failed]: ${err2.message}`);
          }
        }

        return finalizeReply({
          reply: `Notice: The requested model (${model}) is currently experiencing high demand or rate limits. Please try again in a few seconds or switch to **Gemini 3.5 Flash-Lite** in Settings.`,
        });
      }
    }

    // 2. Anthropic Chat
    if (provider === 'anthropic' && (this.anthropicClient || apiKey || process.env.ANTHROPIC_API_KEY)) {
      const client = apiKey
        ? new Anthropic({ apiKey, baseURL: endpoint || undefined })
        : this.anthropicClient || new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! });

      const attemptClaude = async (targetModel: string) => {
        const claudeMessages: any[] = messages.map((m) => {
          let text = m.content;
          if (m.attachments && m.attachments.length > 0) {
            for (const att of m.attachments) {
              if (!att.type.startsWith('image/')) {
                let textContent = att.dataUrl;
                if (att.dataUrl.includes(';base64,')) {
                  try {
                    textContent = Buffer.from(att.dataUrl.split(';base64,')[1], 'base64').toString('utf-8');
                  } catch {}
                }
                text += `\n[Attached File / Code Context: ${att.name}]\n${textContent}`;
              }
            }
          }
          return {
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: text,
          };
        });

        const res = await client.messages.create({
          model: targetModel,
          max_tokens: 2000,
          system: systemContext,
          messages: claudeMessages,
        });

        const rawText = res.content[0].type === 'text' ? res.content[0].text : '';
        return finalizeReply(this.extractReplyAndToolAction(rawText));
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
        return finalizeReply({ reply: `Anthropic Copilot notice: ${err.message}` });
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
              ...messages.map((m) => {
                let text = m.content;
                if (m.attachments && m.attachments.length > 0) {
                  for (const att of m.attachments) {
                    if (!att.type.startsWith('image/')) {
                      let textContent = att.dataUrl;
                      if (att.dataUrl.includes(';base64,')) {
                        try {
                          textContent = Buffer.from(att.dataUrl.split(';base64,')[1], 'base64').toString('utf-8');
                        } catch {}
                      }
                      text += `\n[Attached File / Code Context: ${att.name}]\n${textContent}`;
                    }
                  }
                }
                return { role: m.role, content: text };
              }),
            ],
          }),
        });

        if (!res.ok) throw new Error(`OpenAI API returned status ${res.status}`);
        const data: any = await res.json();
        const rawText = data.choices?.[0]?.message?.content || '';
        return finalizeReply(this.extractReplyAndToolAction(rawText));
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
        return finalizeReply({ reply: `OpenAI Copilot notice: ${err.message}` });
      }
    }

    return finalizeReply({
      reply: `<explanation>
### 🔑 No AI API Key Configured

To enable real-time cloud AI assistance, code explanations, and automatic code fixes, you can obtain a **100% free Gemini API key** from Google AI Studio in about 30 seconds (no credit card required).

#### Steps to get your free key:
1. Open **[Google AI Studio (aistudio.google.com/app/apikey)](https://aistudio.google.com/app/apikey)** and sign in with your Google account.
2. Click the **"Create API key"** button.
3. Copy your generated key (starts with \`AIzaSy...\`).
4. In this IDE, click ⚙️ **Settings** in the top-right navbar (or press \`Ctrl+,\`).
5. Paste your key into the **API Key Vault** and click **Save Settings**.

*Your key is securely encrypted inside your local browser using AES-GCM-256 and is never stored on the server.*
</explanation>`,
    });
  }

  private extractReplyAndToolAction(rawText: string): { reply: string; toolAction?: RemoteControlAction } {
    let toolAction: RemoteControlAction | undefined;

    // 1. Extract structured patch from <code_patch>...</code_patch>
    const patchMatch = rawText.match(/<code_patch>([\s\S]*?)<\/code_patch>/i);
    if (patchMatch) {
      const patchBody = patchMatch[1].trim();
      try {
        let jsonStr = patchBody;
        if (jsonStr.startsWith('```json')) jsonStr = jsonStr.slice(7);
        if (jsonStr.startsWith('```')) jsonStr = jsonStr.slice(3);
        if (jsonStr.endsWith('```')) jsonStr = jsonStr.slice(0, -3);
        const parsed = JSON.parse(jsonStr.trim());
        if (parsed.type === 'edit' || parsed.replacementCode || parsed.code) {
          toolAction = {
            type: 'edit',
            fileName: parsed.fileName || 'main.cpp',
            startLine: parsed.startLine ?? 1,
            endLine: parsed.endLine ?? 1,
            replacementCode: parsed.replacementCode || parsed.code || '',
            explanation: parsed.explanation || 'Applied suggested code fix',
          };
        } else if (parsed.type) {
          toolAction = parsed as RemoteControlAction;
        }
      } catch {
        // Fallback: extract code block inside <code_patch>
        const codeBlock = patchBody.match(/```(?:[a-zA-Z0-9_-]+)?\n?([\s\S]*?)```/);
        const code = codeBlock ? codeBlock[1].trim() : patchBody;
        if (code) {
          toolAction = {
            type: 'edit',
            fileName: 'main.cpp',
            startLine: 1,
            endLine: 1,
            replacementCode: code,
            explanation: 'Applied code replacement',
          };
        }
      }
    }

    // 2. Also check for legacy ```json:action
    const actionMatch = rawText.match(/```json:action\s*([\s\S]*?)\s*```/);
    if (actionMatch && !toolAction) {
      try {
        const parsed = JSON.parse(actionMatch[1].trim());
        toolAction = parsed as RemoteControlAction;
      } catch {
        // Fall through
      }
    }

    return { reply: rawText, toolAction };
  }

  private parseJSONBugReports(
    rawText: string,
    fullCode: string,
    activeLanguage: string = 'cpp'
  ): AIBugReport[] {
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

      const lines = fullCode.split('\n');
      const maxLines = Math.max(1, lines.length);
      const parsed = JSON.parse(jsonStr.trim());
      if (Array.isArray(parsed.reports)) {
        return parsed.reports.map((r: any, idx: number) => {
          const rawStart = Number(r.lineStart) || 1;
          const rawEnd = Number(r.lineEnd) || rawStart;
          const lineStart = Math.min(Math.max(1, rawStart), maxLines);
          const lineEnd = Math.min(Math.max(lineStart, rawEnd), maxLines);
          return {
            id: r.id || `bug-${Date.now()}-${idx}`,
            title: r.title || 'Code Anomaly Spotted',
            severity: r.severity || 'warning',
            lineStart,
            lineEnd,
            explanation: r.explanation || '',
            suggestion: r.suggestion || '',
            originalCode: r.originalCode || '',
            replacementCode: r.replacementCode || '',
          };
        });
      }
    } catch (e) {
      // Fall through to heuristic analysis
    }
    return this.runHeuristicAnalysis(fullCode, [], activeLanguage);
  }

  // Fast local offline heuristic anomaly detector (0ms runtime)
  public runHeuristicAnalysis(
    code: string,
    diagnostics: CompilerDiagnostic[] = [],
    activeLanguage: string = 'cpp'
  ): AIBugReport[] {
    const reports: AIBugReport[] = [];
    const lines = code.split('\n');
    const langLower = (activeLanguage || 'cpp').toLowerCase();

    // If diagnostics are empty, run the appropriate offline language validator
    let effectiveDiags = [...diagnostics];
    if (effectiveDiags.length === 0) {
      if (langLower === 'pseudocode') {
        effectiveDiags = PseudocodeRunner.validate(code);
      } else if (langLower === 'python') {
        effectiveDiags = PolyglotValidator.validatePython(code);
      } else if (langLower === 'java') {
        effectiveDiags = PolyglotValidator.validateJava(code);
      }
    }

    // 1. Compiler diagnostics to actionable reports
    for (const diag of effectiveDiags) {
      reports.push({
        id: `diag-${diag.line}-${diag.column}`,
        title: `${diag.severity === 'error' ? 'Compiler Error' : 'Compiler Warning'}: ${diag.ruleId || 'Syntax Issue'}`,
        severity: diag.severity === 'error' ? 'critical' : 'warning',
        lineStart: diag.line,
        lineEnd: diag.line,
        explanation: diag.message,
        suggestion: diag.suggestedFix || 'Fix syntax error on this line',
        originalCode: lines[diag.line - 1] || '',
        replacementCode: diag.suggestedFix !== undefined ? diag.suggestedFix : undefined,
      });
    }

    // 2. C/C++ ONLY checks: Dynamic memory leak & array bounds overflow
    // STRICT GUARD: NEVER run C++ memory leak or array bounds checks on Java, Python, or Pseudocode!
    const isCppOrC = langLower === 'cpp' || langLower === 'c';
    if (isCppOrC) {
      // Dynamic memory leak detection: new without delete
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

      // Out-of-bounds array access check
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

    const hasKeyAccess = Boolean(apiKey || settings?.isAdmin);
    if (!hasKeyAccess) {
      return this.runHeuristicGrammarCheck(code, fileName, activeLanguage, userMessage);
    }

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
   * Fast local offline heuristic grammar, spelling & cursed naming inspector (0ms)
   * Diagnoses BOTH code syntax and user natural language grammar in string literals.
   */
  public runHeuristicGrammarCheck(
    code: string,
    fileName: string = 'main.cpp',
    activeLanguage: string = 'cpp',
    userMessage: string = ''
  ): GrammarCheckResult {
    return runHeuristicGrammarCheck(code, fileName, activeLanguage, userMessage);
  }

  /**
   * Transcribe recorded audio prompt using Gemini Multimodal Audio Understanding
   */
  public async transcribeAudio(
    audioBase64: string,
    mimeType: string = 'audio/webm',
    settings?: AgentSettings
  ): Promise<string> {
    const provider = settings?.provider || 'gemini';
    const apiKey = settings?.apiKey;

    // Clean MIME type: Strip codec parameters (e.g. 'audio/webm;codecs=opus' -> 'audio/webm')
    const rawMime = (mimeType || 'audio/webm').split(';')[0].trim();
    const cleanMime = rawMime || 'audio/webm';
    const rawBase64 = audioBase64.includes(',') ? audioBase64.split(',')[1] : audioBase64;

    if (!rawBase64) return '';

    // 1. Primary: Gemini Multimodal Audio
    if (this.geminiClient || apiKey || process.env.GEMINI_API_KEY) {
      try {
        const client = (apiKey && !apiKey.startsWith('sk-'))
          ? new GoogleGenerativeAI(apiKey)
          : this.geminiClient || (process.env.GEMINI_API_KEY ? new GoogleGenerativeAI(process.env.GEMINI_API_KEY) : null);

        if (client) {
          const candidateModels = [
            'gemini-2.5-flash',
            'gemini-2.0-flash',
            'gemini-1.5-flash',
            'gemini-3.8-flash',
            'gemini-3.5-flash-lite',
          ];

          for (const modelName of candidateModels) {
            try {
              const model = client.getGenerativeModel({ model: modelName });
              const result = await model.generateContent([
                {
                  inlineData: {
                    data: rawBase64,
                    mimeType: cleanMime,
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
      } catch (geminiErr: any) {
        console.warn('[Transcribe] Gemini client initialization error:', geminiErr.message);
      }
    }

    return '';
  }
}
