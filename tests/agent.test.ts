import { describe, it, expect } from 'vitest';
import { AgentService } from '../server/agent/agent_service';
import { ACTIVE_MODEL_REGISTRY, SILENT_FALLBACK_CHAINS, validateProviderKey } from '../server/agent/model_registry';

describe('AI Agent Anomaly Detection & Model Registry', () => {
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
    expect(leak?.title).toContain('buffer');
    expect(leak?.replacementCode).toContain('delete[] buffer;');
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

  it('registers only active Gemini 2026 models with zero deprecated 1.5/2.0 strings', () => {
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

  it('provides zero-downtime silent fallback chains for high demand', () => {
    expect(SILENT_FALLBACK_CHAINS['gemini-4-argon']).toBe('gemini-3.8-flash');
    expect(SILENT_FALLBACK_CHAINS['gemini-3.8-flash']).toBe('gemini-3.5-flash-lite');
    expect(SILENT_FALLBACK_CHAINS['claude-3-5-sonnet-latest']).toBe('claude-3-5-haiku-latest');
    expect(SILENT_FALLBACK_CHAINS['gpt-4o']).toBe('gpt-4o-mini');
  });

  it('uses in-memory analysis cache for 0ms sub-second re-queries', async () => {
    const agent = new AgentService();
    const code = `int main() { return 0; }`;
    const res1 = await agent.analyzeCode(code);
    const start = performance.now();
    const res2 = await agent.analyzeCode(code);
    const elapsed = performance.now() - start;

    expect(res2).toEqual(res1);
    expect(elapsed).toBeLessThan(10); // Cache hit returns immediately in <10ms
  });
});
