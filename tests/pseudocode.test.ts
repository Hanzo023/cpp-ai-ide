import { describe, it, expect } from 'vitest';
import { PseudocodeRunner } from '../server/compiler/pseudocode_runner';

describe('Omni-Dialect Pseudocode Runner', () => {
  it('handles {var} braces inside and outside quotes and bare identifiers', async () => {
    const code = `
BEGIN
    p = 4
    DISPLAY {P}
    DISPLAY "{P}"
    DISPLAY "Value is {P}"
    DISPLAY p
    DISPLAY P
END
`;
    const runner = new PseudocodeRunner(code);
    const res = await runner.execute();
    expect(res.exitCode).toBe(0);
    const lines = res.stdout.trim().split('\n');
    expect(lines[0]).toBe('4');
    expect(lines[1]).toBe('4');
    expect(lines[2]).toBe('Value is 4');
    expect(lines[3]).toBe('4');
    expect(lines[4]).toBe('4');
  });

  it('handles universal assignments and arithmetic', async () => {
    const code = `
START
    SET a TO 10
    b <- 20
    c := a + b
    DISPLAY "Result is {c}"
STOP
`;
    const runner = new PseudocodeRunner(code);
    const res = await runner.execute();
    expect(res.stdout.trim()).toBe('Result is 30');
    expect(res.executionSteps?.length).toBeGreaterThan(0);
  });

  it('handles Cambridge IGCSE and French Lire/Afficher keywords', async () => {
    const code = `
ALGORITHME TestFrench
VARIABLES
    x : Entier
DEBUT
    x <- 42
    AFFICHER "Le resultat est {x}"
FIN
`;
    const runner = new PseudocodeRunner(code);
    const res = await runner.execute();
    expect(res.stdout.trim()).toBe('Le resultat est 42');
  });

  it('handles input and auto-output', async () => {
    const code = `
BEGIN
    ACCEPT num
END
`;
    const runner = new PseudocodeRunner(code, { autoOutputOnInput: true });
    const res = await runner.execute('99');
    expect(res.stdout).toContain('99');
  });

  it('pauses for interactive input when stdin is empty', async () => {
    const code = `
BEGIN
    INPUT name
    DISPLAY "Hello {name}"
END
`;
    const runner = new PseudocodeRunner(code);
    const res = await runner.execute('');
    expect(res.status).toBe('waiting_for_input');
    expect(res.sessionId).toBeDefined();

    // Now resume with input
    const resumed = await runner.resumeWithInput('Alice');
    expect(resumed.status).toBe('terminated');
    expect(resumed.stdout).toContain('Hello Alice');
  });

  it('validates pseudocode with zero false errors for BEGIN/DISPLAY/END and zero-space quotes', () => {
    const valid1 = `BEGIN\nDISPLAY "Hello"\nEND`;
    const diags1 = PseudocodeRunner.validate(valid1);
    expect(diags1).toEqual([]);

    const valid2 = `Display"Hello"\nAccept num\ndisplay {num}`;
    const diags2 = PseudocodeRunner.validate(valid2);
    expect(diags2).toEqual([]);

    const runner = new PseudocodeRunner('Display"Hello"');
    return runner.execute().then((res) => {
      expect(res.exitCode).toBe(0);
      expect(res.stdout.trim()).toBe('Hello');
    });
  });

  it('detects real syntax errors such as unclosed quotes or missing ENDIF', () => {
    const unclosedQuote = `DISPLAY "Hello\nEND`;
    const diags1 = PseudocodeRunner.validate(unclosedQuote);
    expect(diags1.length).toBeGreaterThan(0);
    expect(diags1[0].ruleId).toBe('pseudocode/unclosed-string');

    const unclosedIf = `IF x > 0 THEN\nDISPLAY "Positive"`;
    const diags2 = PseudocodeRunner.validate(unclosedIf);
    expect(diags2.length).toBeGreaterThan(0);
    expect(diags2[0].ruleId).toBe('pseudocode/unclosed-block');
  });
});
