import { describe, it, expect } from 'vitest';
import { AgentService } from '../server/agent/agent_service';
import { ACTIVE_MODEL_REGISTRY, SILENT_FALLBACK_CHAINS } from '../server/agent/model_registry';

describe('AI Agent Anomaly Detection & Multi-Provider Model Registry', () => {
  it('instantly spots un-freed dynamic memory leaks and suggests delete[]', async () => {
    const code = `
      #include <iostream>
      using namespace std;
      int main() {
        int* buffer = new int[10];
        buffer[0] = 42;
        return 0;
      }
    `;

    const agent = new AgentService();
    const reports = await agent.analyzeCode(code);

    const leak = reports.find((r) => r.id.includes('leak') || r.title.toLowerCase().includes('leak'));
    expect(leak).toBeDefined();
    const leakText = [leak?.title, leak?.explanation, leak?.originalCode, leak?.replacementCode, leak?.suggestion].filter(Boolean).join(' ');
    expect(leakText).toContain('buffer');
    expect(
      Boolean(
        leak?.replacementCode?.includes('delete[]') ||
        leak?.replacementCode?.includes('make_unique') ||
        leak?.replacementCode?.includes('unique_ptr') ||
        leak?.replacementCode?.includes('vector') ||
        leak?.suggestion?.includes('delete[]')
      )
    ).toBe(true);
  });

  it('instantly spots out-of-bounds array access and suggests fix', async () => {
    const code = `
      int main() {
        int arr[5];
        arr[12] = 100;
        return 0;
      }
    `;

    const agent = new AgentService();
    const reports = await agent.analyzeCode(code);

    const oob = reports.find((r) => r.id.includes('oob') || r.title.toLowerCase().includes('overflow') || r.title.toLowerCase().includes('bounds'));
    expect(oob).toBeDefined();
    expect(oob?.explanation).toContain('12');
  });

  it('registers only active Gemini models with zero deprecated 1.5/2.0 strings', () => {
    const geminiModels = ACTIVE_MODEL_REGISTRY.gemini.map((m) => m.id);
    expect(geminiModels).toContain('gemini-3.5-flash-lite');
    expect(geminiModels).toContain('gemini-3.8-flash');
    expect(geminiModels).toContain('gemini-3.6-flash');
    expect(geminiModels).toContain('gemini-4-argon');

    // Verify deprecated models are purged
    expect(geminiModels).not.toContain('gemini-1.5-flash');
    expect(geminiModels).not.toContain('gemini-1.5-pro');
    expect(geminiModels).not.toContain('gemini-2.0-flash');
    expect(geminiModels).not.toContain('gemini-2.5-flash');
  });

  it('registers active upgraded Anthropic, OpenAI, and Ollama models', () => {
    const claudeModels = ACTIVE_MODEL_REGISTRY.anthropic.map((m) => m.id);
    expect(claudeModels).toContain('claude-haiku-5-5');
    expect(claudeModels).toContain('claude-sonnet-5-5');
    expect(claudeModels).toContain('claude-opus-5-5');

    const openaiModels = ACTIVE_MODEL_REGISTRY.openai.map((m) => m.id);
    expect(openaiModels).toContain('gpt-4o-mini');
    expect(openaiModels).toContain('o3-mini');
    expect(openaiModels).toContain('gpt-4o');
    expect(openaiModels).toContain('o1');

    const ollamaModels = ACTIVE_MODEL_REGISTRY.ollama.map((m) => m.id);
    expect(ollamaModels).toContain('qwen2.5-coder:7b');
    expect(ollamaModels).toContain('qwen2.5-coder:14b');
    expect(ollamaModels).toContain('deepseek-r1:7b');
  });

  it('provides zero-downtime silent fallback chains for high demand and legacy auto-routes', () => {
    expect(SILENT_FALLBACK_CHAINS['gemini-4-argon']).toBe('gemini-3.8-flash');
    expect(SILENT_FALLBACK_CHAINS['gemini-3.8-flash']).toBe('gemini-3.5-flash-lite');
    expect(SILENT_FALLBACK_CHAINS['claude-sonnet-5-5']).toBe('claude-haiku-5-5');
    expect(SILENT_FALLBACK_CHAINS['o3-mini']).toBe('gpt-4o-mini');
    expect(SILENT_FALLBACK_CHAINS['gpt-4o']).toBe('gpt-4o-mini');
    expect(SILENT_FALLBACK_CHAINS['codellama:7b']).toBe('qwen2.5-coder:7b');
  });

  it('uses in-memory analysis cache for 0ms sub-second re-queries', async () => {
    const agent = new AgentService();
    const code = `int main() { return 0; }`;
    const res1 = await agent.analyzeCode(code);
    const start = performance.now();
    const res2 = await agent.analyzeCode(code);
    const elapsed = performance.now() - start;

    expect(res2).toEqual(res1);
    expect(elapsed).toBeLessThan(15);
  });
});
