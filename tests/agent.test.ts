import { describe, it, expect } from 'vitest';
import { AgentService } from '../server/agent/agent_service';

describe('AI Agent Anomaly Detection', () => {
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
});
