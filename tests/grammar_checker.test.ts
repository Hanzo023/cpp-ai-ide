import { describe, it, expect } from 'vitest';
import { detectCodeLanguage } from '../src/config/languages';
import { buildSystemPrompt } from '../server/agent/prompts';
import { AgentService } from '../server/agent/agent_service';

describe('Language Auto-Detection & Content-Mismatch Guard', () => {
  it('correctly detects Python code even when selected language is cpp', () => {
    const pythonCode = `
import math

def calculate_area(radius):
    if radius <= 0:
        return 0
    return math.pi * radius ** 2

print(calculate_area(5))
`;
    expect(detectCodeLanguage(pythonCode, 'main.cpp', 'cpp')).toBe('python');
    expect(detectCodeLanguage('', 'script.py', 'cpp')).toBe('python');
  });

  it('correctly detects Pseudocode even when file is untitled or cpp', () => {
    const pseudoCode = `
BEGIN
    DECLARE name : STRING
    DISPLAY "Enter name: "
    ACCEPT name
    DISPLAY "Hello {name}!"
END
`;
    expect(detectCodeLanguage(pseudoCode, 'algo.cpp', 'cpp')).toBe('pseudocode');
    expect(detectCodeLanguage('', 'problem.pseudo', 'cpp')).toBe('pseudocode');
  });

  it('correctly preserves C++ when code has C++ headers or streams', () => {
    const cppCode = `
#include <iostream>
int main() {
    std::cout << "Hello C++" << std::endl;
    return 0;
}
`;
    expect(detectCodeLanguage(cppCode, 'main.cpp', 'cpp')).toBe('cpp');
  });
});

describe('Dynamic Polyglot System Prompt', () => {
  it('includes strict polyglot guardrail preventing C++ overwrite', () => {
    const pythonPrompt = buildSystemPrompt('python', 'app.py', 'chat');
    expect(pythonPrompt).toContain('PYTHON');
    expect(pythonPrompt).toContain('NEVER flag valid PYTHON syntax as C++ errors');
    expect(pythonPrompt).toContain('NEVER replace PYTHON code with C++ code');

    const pseudoPrompt = buildSystemPrompt('pseudocode', 'main.pseudo', 'chat', 'universal');
    expect(pseudoPrompt).toContain('PSEUDOCODE');
    expect(pseudoPrompt).toContain('NEVER replace PSEUDOCODE code with C++ code');
  });

  it('generates Grammar Checker prompt with skull damage criteria', () => {
    const grammarPrompt = buildSystemPrompt('python', 'test.py', 'grammar');
    expect(grammarPrompt).toContain('Grammar Checker 💀');
    expect(grammarPrompt).toContain('SKULL DAMAGE METER');
    expect(grammarPrompt).toContain('Bro Invented a New Language');
  });
});

describe('Grammar Checker 💀 Diagnostic Heuristics', () => {
  const agentService = new AgentService();

  it('detects cursed variable names and keyword typos', () => {
    const chaoticCode = `
def funtion_calc():
    int thingy2 = 100
    temp12345 = thingy2 * 2
    // idk what this does pls work
    retrun temp12345
`;
    const result = agentService.runHeuristicGrammarCheck(chaoticCode, 'calc.py', 'python');

    expect(result.skullDamageScore).toBeGreaterThanOrEqual(3);
    expect(result.items.some((i) => i.category === 'typo_keyword')).toBe(true);
    expect(result.items.some((i) => i.category === 'cursed_variable')).toBe(true);
    expect(result.items.some((i) => i.category === 'chaotic_comment')).toBe(true);
    expect(result.fixedCode).toContain('return');
  });

  it('detects polyglot confusion (C++ streams in Python)', () => {
    const mixedCode = `
def main():
    std::cout << "Why is this in Python?" << std::endl;
`;
    const result = agentService.runHeuristicGrammarCheck(mixedCode, 'script.py', 'python');
    expect(result.items.some((i) => i.category === 'polyglot_confusion')).toBe(true);
  });

  it('detects user spelling/grammar mistakes inside string literals even when syntax is valid (e.g. DISPLAY "Helow!")', () => {
    const code = `DISPLAY "Helow!"`;
    const result = agentService.runHeuristicGrammarCheck(code, 'main.pseudo', 'pseudocode');
    expect(result.items.some((i) => i.category === 'user_grammar')).toBe(true);
    const item = result.items.find((i) => i.whatYouWrote.toLowerCase() === 'helow');
    expect(item).toBeDefined();
    expect(item?.whatYouMeant.toLowerCase()).toBe('hello');
    expect(result.fixedCode).toContain('DISPLAY "Hello!"');
  });

  it('detects user string typos in C++ string streams', () => {
    const code = `#include <iostream>
int main() {
    std::cout << "Welcom to my calculater!" << std::endl;
    return 0;
}`;
    const result = agentService.runHeuristicGrammarCheck(code, 'main.cpp', 'cpp');
    expect(result.items.some((i) => i.category === 'user_grammar')).toBe(true);
    expect(result.fixedCode).toContain('Welcome to my calculator!');
  });

  it('returns clean score for pristine code', () => {
    const cleanCode = `
#include <iostream>

int calculateSum(int a, int b) {
    return a + b;
}
`;
    const result = agentService.runHeuristicGrammarCheck(cleanCode, 'main.cpp', 'cpp');
    expect(result.skullDamageScore).toBe(1);
    expect(result.items.length).toBe(0);
  });
});
