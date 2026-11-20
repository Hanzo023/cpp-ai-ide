# AI Assistant v2 Architecture & Implementation Blueprint

> **Architectural Premise**: The current AI assistant in C++ AI Studio operates as a single-turn, blocking HTTP wrapper designed strictly around compiler error fixes. Transforming it into a fast, clever, general-purpose web AI assistant requires decoupling general reasoning from editor buffer dumps, replacing blocking POST requests with true Server-Sent Events (SSE) streaming via the official Google GenAI SDK (`@google/genai`), resolving parameter validation failures on `gemini-3.8-flash`, and establishing persistent multi-thread conversation memory.

---

## 1. Deep Audit & Root Cause Analysis

A thorough audit of `src/components/agent-panel/AIAgentPanel.tsx`, `server/index.ts`, `server/agent/agent_service.ts`, `server/agent/model_registry.ts`, `server/agent/prompts.ts`, `src/services/connectionManager.ts`, `src/App.tsx`, `src/utils/editorContext.ts`, and `src/utils/streamParser.ts` reveals critical structural bottlenecks across four distinct failure domains.

### 1.1 Latency & Throughput Bottlenecks

| Pipeline Stage | Current Implementation | Structural Root Cause | Latency Impact |
|---|---|---|---|
| **API Transport** | Blocking HTTP POST to `/api/agent/chat` | Client `await connectionManager.chat(...)` awaits full completion before receiving a single byte. Zero HTTP chunking or SSE. | **3,000ms – 6,500ms** Time-To-First-Token (TTFT) |
| **Server Inference** | Monolithic `generateContent()` | Server does not stream chunks from Google/Anthropic/OpenAI; it blocks until response finishes, then executes synchronous `redactSecrets()` on the entire string. | Adds **1,500ms – 4,000ms** server hold time |
| **Client UI Display** | Synthetic 15ms `setInterval` typewriter | Lines 2157–2219 of `src/App.tsx` slice the already-completed string across ~45 interval steps (`step = Math.ceil(totalLen / 45)`). | **+675ms** artificial delay *after* the request completes |
| **Prompt Token Bloat** | Unconditional full-buffer dump | `buildSystemPrompt()` (222 lines) + `numberedCode` (up to 8,000 chars) + diagnostics + AST injected into every prompt, even for "hello" or math Q&A. | **800 – 2,500 extra input tokens** processed per turn |

> **Key Architectural Insight**: The assistant currently exhibits a perceived latency of 4 to 8 seconds. More than 80% of this delay is self-inflicted by architectural decisions (blocking transport, prompt bloat, and a synthetic typewriter) rather than upstream LLM execution speed.

### 1.2 API Validation Errors on `gemini-3.8-flash`

The workspace contains multiple triggers that cause `gemini-3.8-flash` to fail validation or silently drop requests:

1. **Unsupported Generation Parameters with Reasoning**:
   In `src/services/connectionManager.ts` (lines 1023–1026) and `server/agent/agent_service.ts`:
   ```typescript
   generationConfig: {
     temperature: (req.settings as any)?.temperature ?? 0.2,
     maxOutputTokens: 2048,
   }
   ```
   On `gemini-3.8-flash` and Gemini 3 series models with thinking active, passing `temperature` and `top_p` triggers upstream API validation errors (`Invalid value for generation_config.temperature: Temperature is not supported when thinking is enabled`).
2. **Invalid Thinking Level Values**:
   In `gemini-3.8-flash`, specifying `thinking_level: "MINIMAL"` fails validation. `MINIMAL` is only valid on select previews and requires exact lowercase casing (`minimal`) or is rejected in favor of `low`, `medium`, or `high`.
3. **Non-Alternating Conversation History**:
   In `server/agent/agent_service.ts` (lines 467–497):
   ```typescript
   for (const m of messages) {
     contents.push({
       role: m.role === 'assistant' ? 'model' : 'user',
       parts,
     });
   }
   ```
   If a user submits consecutive turns (e.g., retried prompts, attached images, or automated heal actions) or if an assistant message is prepended as a greeting, the history contains adjacent identical roles (`user` followed by `user`, or `model` followed by `model`). Gemini's REST API strictly requires alternating turns:
   > `400 Invalid Argument: Please ensure that multiturn requests alternate between user and model roles.`
4. **Empty Content Parts**:
   If a message contains empty strings (`parts: [{ text: "" }]`) or unparsed binary data, the API rejects the payload with:
   > `400 Invalid Argument: Content should contain at least one valid part.`
5. **Forced Downgrade Gate in `App.tsx`**:
   In `src/App.tsx` (lines 457–458):
   ```typescript
   if (parsed.model === 'gemini-3.8-flash') {
     parsed.model = 'gemini-3.5-flash-lite';
   }
   ```
   The application actively strips `gemini-3.8-flash` out of saved settings and forces a downgrade to `gemini-3.5-flash-lite` on load.
6. **Legacy SDK Dependency**:
   `package.json` relies on `@google/generative-ai` (`^0.24.1`). The current official SDK is `@google/genai`, which natively standardizes Gemini 3.8 thinking configs, interactions, and streaming APIs.

### 1.3 Weak Conversation State & Memory Deficits

1. **Transient Single-Array React State**:
   `src/App.tsx` maintains chat strictly via `const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])`. Reloading the page or switching workspaces instantly purges all conversation history.
2. **Zero Thread Support**:
   There is no concept of conversation sessions. A single ongoing chat mixes compiler bug traces, math derivations, C++ refactorings, and general questions into one unsegmented list.
3. **Missing Session Context & Personalization**:
   The assistant has no memory of user preferences (preferred C++ standard, target dialect, conciseness level, or skill tier).
4. **No History Truncation Strategy**:
   The client simply slices the last 8 messages (`messages.slice(-8)` in fallback) or dumps all messages without token budgeting, leading to context clipping or sudden failure on extended chats.

### 1.4 Context Injection Inefficiencies & Disconnect from Monaco

1. **Indiscriminate Editor Buffer Ingestion**:
   In `server/agent/prompts.ts` (line 413) and `server/agent/agent_service.ts` (line 424):
   ```typescript
   STRICT INSTRUCTION: Every reported issue, diagnostic, explanation, or code patch MUST reference a valid line number strictly between 1 and ${totalLines} from this exact file (${fileName}). NEVER cite line numbers outside this range.
   ```
   Every query—including "What is photosynthesis?" or "Brainstorm names for my app"—is forced through this prompt constraint. The model attempts to cite line numbers in `main.cpp` or rejects answering non-coding questions.
2. **Inconsistent Line Prefixing**:
   Lines in `src/utils/editorContext.ts` are formatted as `${idx + 1} | ${line}` instead of standardized zero-padded line tokens (`L001 | <code>`). This hampers precise regex extraction of line references from model replies.
3. **Missing Interactive Line Anchors in UI**:
   When the assistant outputs citations like `Line 14` or `Lines 22-28`, `AIAgentPanel.tsx` renders them as plain static text. There is no click handler to scroll Monaco or highlight the referenced lines.

---

## 2. Target System Architecture (AI Assistant v2)

The upgraded architecture splits the system into cleanly bounded modules: a **Multi-Protocol Transport Engine**, a **Native Gemini 3.8 Flash Driver**, an **Adaptive Context Router**, an **Interactive Monaco Bridge**, and a **Persistent Thread Store**.

```mermaid
flowchart TD
    User([User Prompt / Query]) --> Router{Context Router}
    
    subgraph Client ["Client Layer (React / Monaco / TypeScript)"]
        Router -->|General Q&A, Brainstorm, Writing| GeneralContext[Minimal Persona Context]
        Router -->|Code Question / Fix / Selection| CodeContext[Bounded Code Context: L001 | Code + Diags]
        
        GeneralContext --> TransportClient[Stream Transport Client]
        CodeContext --> TransportClient
        
        TransportClient --> SSEStream[SSE EventSource / Fetch Reader]
        SSEStream --> UIStream[Incremental Stream Parser]
        UIStream --> UIComponent[AIAgentPanel.tsx]
        
        UIComponent -->|Click Line Anchor| MonacoBridge[Monaco Editor: revealLineInCenter]
        UIComponent -->|Save Turn| ThreadStore[(IndexedDB / LocalStorage Thread Store)]
    end

    subgraph Server ["Server Layer (Node.js / Express / SSE)"]
        TransportClient -->|POST /api/agent/chat/stream| StreamRoute[SSE Streaming Route]
        
        StreamRoute --> Normalizer[Turn Normalizer: Role Alternation & Clean Parts]
        Normalizer --> ProviderSwitch{Provider Switch}
        
        ProviderSwitch -->|gemini-3.8-flash| GenAISDK[Google GenAI SDK @google/genai]
        ProviderSwitch -->|Custom / OpenAI Endpoint| OpenAISDK[OpenAI-Compatible SSE Streamer]
        ProviderSwitch -->|Anthropic| AnthropicSDK[Anthropic Streaming Messages]
        
        GenAISDK --> SSEFlush[Flush Chunk to Client]
        OpenAISDK --> SSEFlush
        AnthropicSDK --> SSEFlush
    end
```

---

## 3. Core Subsystem Blueprints

### 3.1 Adaptive Context Router & Prompt Architecture

Instead of dumping the editor buffer on every request, the **Context Router** dynamically classifies user intent into three tiers before constructing the prompt payload.

#### Comparison: Context Strategy by User Intent

| Feature | General Assistant Mode | Active Code Context Mode | Diagnostic / Doctor Mode |
|---|---|---|---|
| **Trigger Criteria** | General queries, questions without code keywords, no active file selection | Explicit user request about code, active selection, or reference to editor file | User clicks "Check Anomaly", "Fix Line", or compiler diagnostics exist |
| **System Instruction** | Fast, clever, versatile polymath (Opus-style intellectual rigor) | Senior software architect & systems engineer | Static analyzer & precision code patch generator |
| **Editor Buffer Included** | **None (0 tokens)** | Bounded snippet (selection ± 10 lines) or file if < 250 lines | Full numbered file with strict bounds |
| **Line Numbering Format** | N/A | `L001 | <code>` (zero-padded 3-4 digits) | `L001 | <code>` (zero-padded 3-4 digits) |
| **Diagnostics Included** | None | Only if errors exist | Full compiler diagnostics & stderr |
| **Output Delimiters** | Clean Markdown (optional `<thinking>`) | `<thinking>`, `<explanation>`, optional `<code_patch>` | Strict JSON schema or `<code_patch>` |

#### Dynamic Context Detection Logic
```typescript
export type AssistantContextMode = 'general' | 'code' | 'doctor';

export function resolveContextMode(
  prompt: string,
  hasSelection: boolean,
  hasDiagnostics: boolean,
  forceMode?: AssistantContextMode
): AssistantContextMode {
  if (forceMode) return forceMode;
  if (hasDiagnostics) return 'code';
  if (hasSelection) return 'code';

  const codeKeywords = /\b(code|function|compile|compiler|error|bug|fix|segfault|syntax|refactor|class|struct|pointer|include|main|line|diagnostics|run|output)\b/i;
  if (codeKeywords.test(prompt)) {
    return 'code';
  }

  return 'general';
}
```

#### Zero-Padded Line Formatting Protocol
Line numbers are formatted with explicit `L001 |` prefixes to eliminate token parsing ambiguities:
```typescript
export function formatNumberedLines(code: string, startLine: number = 1): string {
  const lines = code.split('\n');
  const padLength = Math.max(3, String(lines.length + startLine - 1).length);
  return lines
    .map((line, idx) => {
      const lineNum = String(startLine + idx).padStart(padLength, '0');
      return `L${lineNum} | ${line}`;
    })
    .join('\n');
}
```

---

### 3.2 Native Gemini 3.8 Flash Driver & SDK Migration

Migrate from the legacy `@google/generative-ai` package to the current `@google/genai` SDK.

#### Upstream SDK Specification for `gemini-3.8-flash`
1. **SDK Import**:
   ```typescript
   import { GoogleGenAI } from '@google/genai';
   ```
2. **Generation Configuration Standards**:
   - **Do NOT pass `temperature` or `top_p`** when `thinkingConfig` is present on reasoning models.
   - Configure `thinkingConfig` with valid levels (`low`, `medium`, or `high`). Omit `minimal` for `gemini-3.8-flash`.
   - Enable `includeThoughts: true` to stream thoughts inside `<thinking>` blocks.

#### Multi-Turn History Normalization Engine
Before forwarding conversation turns to `@google/genai`, the payload must pass through a strict normalizer that guarantees:
- Roles strictly alternate between `user` and `model`.
- Consecutive turns of the same role are merged into a single multi-part turn.
- The history never begins with an orphaned `model` turn.
- Empty text strings or whitespace-only parts are stripped.

```typescript
export interface NormalizedContentTurn {
  role: 'user' | 'model';
  parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
}

export function normalizeConversationHistory(
  rawMessages: Array<{ role: string; content: string; attachments?: any[] }>
): NormalizedContentTurn[] {
  const turns: NormalizedContentTurn[] = [];

  for (const msg of rawMessages) {
    const textContent = (msg.content || '').trim();
    const parts: NormalizedContentTurn['parts'] = [];

    if (textContent) {
      parts.push({ text: textContent });
    }

    if (msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        if (att.type?.startsWith('image/') && att.dataUrl) {
          const base64Data = att.dataUrl.includes('base64,')
            ? att.dataUrl.split('base64,')[1]
            : att.dataUrl;
          parts.push({
            inlineData: {
              mimeType: att.type,
              data: base64Data,
            },
          });
        } else if (att.dataUrl) {
          let text = att.dataUrl;
          if (att.dataUrl.includes(';base64,')) {
            try {
              text = Buffer.from(att.dataUrl.split(';base64,')[1], 'base64').toString('utf-8');
            } catch {}
          }
          parts.push({ text: `\n[Attachment: ${att.name || 'file'}]\n${text}` });
        }
      }
    }

    if (parts.length === 0) continue;

    const mappedRole: 'user' | 'model' = msg.role === 'assistant' ? 'model' : 'user';

    // Merge adjacent turns with identical roles
    const lastTurn = turns[turns.length - 1];
    if (lastTurn && lastTurn.role === mappedRole) {
      lastTurn.parts.push(...parts);
    } else {
      turns.push({ role: mappedRole, parts });
    }
  }

  // Ensure first turn is from user
  while (turns.length > 0 && turns[0].role === 'model') {
    turns.shift();
  }

  return turns;
}
```

---

### 3.3 End-to-End Streaming Pipeline (Server-Sent Events)

Replace the blocking POST request with an SSE streaming architecture.

```mermaid
sequenceDiagram
    autonumber
    actor User as User / Client UI
    participant CM as ConnectionManager
    participant SSE as Express SSE (/api/agent/chat/stream)
    participant SDK as @google/genai SDK
    participant Monaco as Monaco Editor

    User->>CM: Submit prompt ("Optimize line 14")
    CM->>SSE: POST /api/agent/chat/stream (ReadableStream)
    SSE->>SSE: Set Headers: text/event-stream, no-cache
    SSE->>SDK: ai.models.generateContentStream({ model: 'gemini-3.8-flash', ... })
    
    loop Stream Chunks
        SDK-->>SSE: stream chunk (thought or text)
        SSE-->>CM: data: {"type":"thought"|"text","content":"..."}\n\n
        CM-->>User: Update live message bubble (0ms delay)
    end

    SSE-->>CM: data: {"type":"done","toolAction":null}\n\n
    User->>Monaco: Click rendered [Line 14] anchor
    Monaco-->>User: revealLineInCenter(14) + highlight
```

#### Server SSE Protocol Contract
- **Endpoint**: `POST /api/agent/chat/stream`
- **Headers**:
  - `Content-Type: text/event-stream`
  - `Cache-Control: no-cache`
  - `Connection: keep-alive`
- **Chunk Events**:
  - `data: {"type": "thought", "chunk": "..."}`
  - `data: {"type": "text", "chunk": "..."}`
  - `data: {"type": "patch", "patch": { ... }}`
  - `data: {"type": "done"}`
  - `data: {"type": "error", "message": "..."}`

---

### 3.4 Interactive Monaco Editor Line Anchors

The assistant UI must parse line citations and render interactive anchors.

#### Line Reference Regex & Parsing
The markdown renderer will match patterns such as:
- `Line 14` / `line 14`
- `Lines 14-22` / `lines 14-22`
- `[Line 14]` / `[Line 14-20]`
- `L014` / `[L014]`
- `L014-L020`

```typescript
export interface LineAnchorMatch {
  raw: string;
  startLine: number;
  endLine?: number;
}

export function parseLineAnchors(text: string): Array<string | LineAnchorMatch> {
  const anchorRegex = /\b(?:\[?(?:Line|Lines|L)\s*(\d+)(?:\s*(?:-|to)\s*(\d+))?\]?)\b/gi;
  const tokens: Array<string | LineAnchorMatch> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = anchorRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    tokens.push({
      raw: match[0],
      startLine: parseInt(match[1], 10),
      endLine: match[2] ? parseInt(match[2], 10) : undefined,
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }

  return tokens;
}
```

#### Action Handlers in Monaco
When a user clicks a line anchor button:
```typescript
const handleLineAnchorClick = (startLine: number, endLine?: number) => {
  if (!editorInstance) return;
  editorInstance.revealLineInCenter(startLine);
  editorInstance.setPosition({ lineNumber: startLine, column: 1 });
  
  // Highlight line(s) temporarily with 2s fade
  const monaco = (window as any).monaco;
  if (!monaco) return;
  
  const targetEnd = endLine || startLine;
  const decorations = editorInstance.deltaDecorations([], [
    {
      range: new monaco.Range(startLine, 1, targetEnd, 1),
      options: {
        isWholeLine: true,
        className: 'bg-cyan-500/25 border-l-2 border-cyan-400',
      },
    },
  ]);
  
  setTimeout(() => {
    try {
      editorInstance.deltaDecorations(decorations, []);
    } catch {}
  }, 2200);
};
```

---

### 3.5 Persistent Multi-Thread Conversation Store

The single transient array in React state is replaced by an IndexedDB / `localStorage`-backed repository supporting multi-thread persistence.

#### Data Schema
```typescript
export interface ChatThread {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  pinned?: boolean;
  contextMode: 'general' | 'code' | 'doctor';
  messages: ChatMessage[];
  modelId: string;
  activeFileName?: string;
}

export interface AssistantSessionProfile {
  userName?: string;
  skillLevel: 'beginner' | 'intermediate' | 'expert';
  conciseness: 'ultra-concise' | 'balanced' | 'deep';
  preferredCppStandard: string;
  defaultModel: string;
}
```

#### Storage Keys & Lifecycle
- `cpp_studio_threads_v2`: Serialized array of `ChatThread` objects.
- `cpp_studio_active_thread_id`: ID of currently active thread.
- `cpp_studio_assistant_profile`: User preferences and persona configuration.
- **Thread Management Actions**:
  - `createThread(initialPrompt?)`: Creates and selects a new conversation thread.
  - `switchThread(threadId)`: Loads conversation history into active view.
  - `renameThread(threadId, newTitle)`: Updates thread title.
  - `deleteThread(threadId)`: Deletes thread and falls back to newest thread.
  - `clearCurrentThread()`: Clears messages within active thread while preserving thread ID.

---

### 3.6 Custom OpenAI-Compatible Endpoints & Model Registry

Maintain compatibility with OpenAI-compatible endpoints (Ollama, OpenRouter, vLLM, DeepSeek, LocalAI) and arbitrary model IDs.

#### Capabilities
1. **Arbitrary Custom Model IDs**:
   Users can type any custom model string (e.g., `deepseek-chat`, `qwen2.5-coder:32b`, `llama-3.3-70b-versatile`, `mistral-large`) in settings without validation errors.
2. **OpenAI SSE Adapter**:
   The backend streaming route adapts `https://<endpoint>/chat/completions` with `stream: true`, parsing `data: {"choices":[{"delta":{"content":"..."}}]}` lines and piping them through the unified SSE protocol.
3. **Encrypted Vault Storage**:
   Vault keys and custom endpoints remain securely stored in browser storage (`AES-GCM-256`) and forwarded via `x-ai-api-key` and `x-ai-endpoint` headers.

---

## 4. File-by-File Modification Blueprint

The following table documents every file slated for refactoring and its specific architectural delta.

| File Path | Component / Layer | Primary Architectural Changes |
|---|---|---|
| `package.json` | Dependencies | Add `@google/genai` (current official SDK) while maintaining `@anthropic-ai/sdk`. |
| `server/index.ts` | Server / Routes | Register `POST /api/agent/chat/stream` SSE endpoint with proper keep-alive headers. |
| `server/agent/agent_service.ts` | Server / Agent Logic | Implement `chatStream()` using `@google/genai`; remove invalid `temperature` when thinking is active; implement `normalizeConversationHistory()`. |
| `server/agent/model_registry.ts` | Server / Config | Update `gemini-3.8-flash` metadata; remove forced downgrade aliases; add support for arbitrary custom models. |
| `server/agent/prompts.ts` | Server / Prompts | Decouple prompts into **General Mode** vs **Code Mode**; remove compulsory line number enforcement on general Q&A; apply `L001 \|` formatting. |
| `src/services/connectionManager.ts` | Client / Transport | Add `streamChat()` with `ReadableStream` reader; update fallback execution to handle streaming; remove `temperature` on reasoning models. |
| `src/App.tsx` | Client / Root State | Replace transient `chatMessages` with `useChatThreads` persistent state; eliminate fake typewriter `setInterval`; restore `gemini-3.8-flash` selection. |
| `src/components/agent-panel/AIAgentPanel.tsx` | Client / UI | Add thread drawer/selector; render clickable `[Line X]` anchors; integrate live SSE streaming directly into chat bubbles; polish thinking accordion. |
| `src/utils/editorContext.ts` | Client / Context | Update `formatCodeWithLineNumbers` to use zero-padded `L001 \|` format; add windowed context extractor (`selection ± 10 lines`). |
| `src/utils/streamParser.ts` | Client / Parser | Enhance progressive delimiter parser to stream `<thinking>` and `<explanation>` smoothly in real time without buffering. |
| `src/services/threadStorage.ts` (New) | Client / Storage | Implement `ThreadStorageService` for IndexedDB/localStorage CRUD operations on conversation threads. |

---

## 5. Risk Assessment & Mitigation Strategies

| Potential Risk | Severity | Root Vulnerability | Mitigation Strategy |
|---|---|---|---|
| **SSE Connection Interruption** | Medium | Network drop during streaming leaves message incomplete | Auto-close stream on disconnect, mark message as `isStreaming: false`, and preserve received chunks. |
| **Model Leaking Raw `<code_patch>` in Chat** | Low | Model misses closing XML tags | `streamParser.ts` sanitizes and strips `<code_patch>` and unescaped JSON keys from the visible explanation. |
| **Monaco Disconnected on Line Click** | Low | User closes editor tab or switches to non-editor view | Check `monacoEditorRef.current?.getModel()` before attempting line reveal; gracefully display toast if file is not open. |
| **LocalStorage Quota Exceeded on Threads** | Medium | Extended multi-turn chats accumulate megabytes of text | Implement rolling 30-turn truncation per thread; serialize older history or offload to IndexedDB. |
| **Custom Endpoint SSRF** | High | User configures internal loopback or cloud metadata endpoint | Retain strict `isSafeEndpoint()` validation on custom URLs. |

---

## 6. Phased Implementation Roadmap

1. **Phase 1: Explore & Plan (Current)**
   - Author this architectural blueprint (`plans/ai-assistant-v2.md`).
   - Audit all 9 codebase files and confirm all root causes.
2. **Phase 2: Core Server & SDK Migration**
   - Install `@google/genai`.
   - Implement `chatStream` in `server/agent/agent_service.ts` with turn normalization and thinking configuration.
   - Register SSE streaming endpoint in `server/index.ts`.
   - Update `server/agent/prompts.ts` with intent-based prompts and `L001 |` formatting.
3. **Phase 3: Client Transport & Context Integration**
   - Implement SSE consumer in `src/services/connectionManager.ts`.
   - Eliminate synthetic typewriter in `src/App.tsx`.
   - Update `src/utils/editorContext.ts` to pad line numbers and support windowed context.
4. **Phase 4: Thread Persistence & UI Ergonomics**
   - Create `src/services/threadStorage.ts` and bind persistent thread state in `src/App.tsx`.
   - Add thread switcher and history drawer to `src/components/agent-panel/AIAgentPanel.tsx`.
   - Implement clickable `[Line X]` anchors connecting to Monaco editor.
5. **Phase 5: Verification & End-to-End Testing**
   - Verify zero-latency streaming on `gemini-3.8-flash`.
   - Test general Q&A without editor code contamination.
   - Test custom OpenAI endpoints and model IDs.
   - Verify thread persistence across browser refreshes.
