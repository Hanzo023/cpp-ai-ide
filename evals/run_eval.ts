import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applySearchReplacePatch,
  computeSha256,
  extractSearchReplaceBlocks,
} from '../shared/searchReplace';
import type {
  AIStreamRequest,
  AgentRepairEvent,
  AgentTraceStep,
} from '../shared/types';
import { type AiRequestAuthHeaders, streamAiResponse } from '../server/ai/aiService';
import { runCompilerVerifiedRepairAgent } from '../server/ai/repairAgent';
import { loadServerConfig } from '../server/config';
import { compileCpp, runInSandbox } from '../server/cpp/index';

type BenchmarkCategory = 'syntax_type' | 'memory_ub' | 'logic_algo' | 'cs_curriculum';

interface BenchmarkCase {
  id: string;
  category: BenchmarkCategory;
  title: string;
  difficulty: 'easy' | 'medium' | 'hard';
  buggyCode: string;
  stdin: string;
  expectedStdout: string;
}

interface ConditionResult {
  compilePassed: boolean;
  testPassed: boolean;
  patchValid: boolean;
  iterations: number;
  latencyMs: number;
  model: string;
  error?: string;
}

interface CaseEvalResult {
  id: string;
  category: BenchmarkCategory;
  title: string;
  difficulty: BenchmarkCase['difficulty'];
  baseline: ConditionResult;
  agent: ConditionResult;
}

interface AggregateMetrics {
  totalCases: number;
  compilePassCount: number;
  compilePassRatePct: number;
  testPassCount: number;
  testPassRatePct: number;
  patchValidCount: number;
  patchValidRatePct: number;
  avgIterations: number;
  avgLatencyMs: number;
}

interface CategoryBreakdown {
  category: BenchmarkCategory;
  totalCases: number;
  baseline: AggregateMetrics;
  agent: AggregateMetrics;
}

interface BenchmarkReportData {
  generatedAt: string;
  datasetPath: string;
  totalCases: number;
  model: string;
  maxIterations: number;
  aggregate: {
    baseline: AggregateMetrics;
    agent: AggregateMetrics;
  };
  categories: CategoryBreakdown[];
  cases: CaseEvalResult[];
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATASET_PATH = path.join(SCRIPT_DIR, 'datasets', 'cpp_bug_bench.json');
const RESULTS_DIR = path.join(SCRIPT_DIR, 'results');
const LATEST_JSON_PATH = path.join(RESULTS_DIR, 'latest.json');
const REPORT_MD_PATH = path.join(RESULTS_DIR, 'benchmark-report.md');

const CATEGORIES: BenchmarkCategory[] = [
  'syntax_type',
  'memory_ub',
  'logic_algo',
  'cs_curriculum',
];

const CATEGORY_LABELS: Record<BenchmarkCategory, string> = {
  syntax_type: 'Syntax & Type',
  memory_ub: 'Memory & UB',
  logic_algo: 'Logic & Algorithms',
  cs_curriculum: 'CS Curriculum',
};

function parseArgs(argv: string[]): { limit?: number; delayMs: number; model?: string } {
  let limit: number | undefined;
  let delayMs = 1500;
  let model: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--limit' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        limit = parsed;
      }
      i += 1;
    } else if (arg.startsWith('--limit=')) {
      const parsed = Number.parseInt(arg.slice('--limit='.length), 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        limit = parsed;
      }
    } else if (arg === '--delay-ms' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        delayMs = parsed;
      }
      i += 1;
    } else if (arg === '--model' && argv[i + 1]) {
      model = argv[i + 1].trim();
      i += 1;
    }
  }

  return { limit, delayMs, model };
}

function normalizeOutput(value: string): string {
  return value.replace(/\r\n/g, '\n').trim();
}

function formatNumberedCode(code: string): string {
  return code
    .split(/\r?\n/)
    .map((line, idx) => `${idx + 1} | ${line}`)
    .join('\n');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRateLimitError(message?: string): boolean {
  if (!message) return false;
  return /\b429\b|RESOURCE_EXHAUSTED|quota|rate limit|503|UNAVAILABLE|overloaded/i.test(message);
}

async function runSingleShotBaseline(
  benchCase: BenchmarkCase,
  authHeaders: AiRequestAuthHeaders,
  model: string
): Promise<ConditionResult> {
  const startMs = Date.now();
  const fileName = `${benchCase.id}.cpp`;
  const baseHash = await computeSha256(benchCase.buggyCode);

  const prompt = [
    `Fix the C++ bug in \`${fileName}\` (${benchCase.title}).`,
    `Given stdin:\n\`\`\`\n${benchCase.stdin.trimEnd()}\n\`\`\``,
    `The program must compile cleanly with g++ and print the exact expected stdout:\n\`\`\`\n${benchCase.expectedStdout}\n\`\`\``,
    'Return your fix strictly using one or more SEARCH/REPLACE blocks in this exact format:',
    '<<<<<<< SEARCH',
    '<exact existing lines>',
    '=======',
    '<replacement lines>',
    '>>>>>>> REPLACE',
  ].join('\n\n');

  const request: AIStreamRequest = {
    provider: 'gemini',
    model,
    agentMode: 'chat',
    messages: [{ role: 'user', content: prompt }],
    context: {
      fileName,
      baseHash,
      totalLines: benchCase.buggyCode.split(/\r?\n/).length,
      cursorLine: 1,
      activeLanguage: 'cpp',
      diagnostics: [],
      foreignDiagnostics: [],
      numberedCodeWindow: formatNumberedCode(benchCase.buggyCode),
    },
  };

  let llmText = '';
  let usedModel = model;
  let llmError: string | undefined;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);

  try {
    await streamAiResponse(request, authHeaders, controller.signal, (event) => {
      if (event.type === 'text') {
        llmText += event.delta;
      } else if (event.type === 'done' && event.model) {
        usedModel = event.model;
      } else if (event.type === 'error') {
        llmError = event.message;
      }
    });
  } catch (err) {
    llmError = err instanceof Error ? err.message : String(err);
  } finally {
    clearTimeout(timeout);
  }

  if (llmError) {
    return {
      compilePassed: false,
      testPassed: false,
      patchValid: false,
      iterations: 1,
      latencyMs: Date.now() - startMs,
      model: usedModel,
      error: llmError,
    };
  }

  const blocks = extractSearchReplaceBlocks(llmText);
  let candidateCode = benchCase.buggyCode;
  let appliedCount = 0;

  for (const block of blocks) {
    const hash = await computeSha256(candidateCode);
    const applied = await applySearchReplacePatch(candidateCode, {
      baseHash: hash,
      searchBlock: block.search,
      replaceBlock: block.replace,
    });
    if (applied.success && applied.updatedContent !== undefined) {
      candidateCode = applied.updatedContent;
      appliedCount += 1;
    }
  }

  const patchValid = appliedCount > 0 && candidateCode !== benchCase.buggyCode;
  if (!patchValid) {
    return {
      compilePassed: false,
      testPassed: false,
      patchValid: false,
      iterations: 1,
      latencyMs: Date.now() - startMs,
      model: usedModel,
      error: blocks.length === 0 ? 'No SEARCH/REPLACE blocks found.' : 'Patch failed to apply.',
    };
  }

  let compileResult;
  try {
    compileResult = await compileCpp({
      files: [{ name: fileName, content: candidateCode }],
      entryFile: fileName,
      isC: false,
      buildMode: 'single',
      unbufferedStdout: true,
    });

    const compilePassed = Boolean(compileResult.success && compileResult.binaryPath);
    if (!compilePassed) {
      return {
        compilePassed: false,
        testPassed: false,
        patchValid: true,
        iterations: 1,
        latencyMs: Date.now() - startMs,
        model: usedModel,
      };
    }

    const runResult = await runInSandbox({
      executablePath: compileResult.binaryPath!,
      cwd: compileResult.workDir,
      stdin: benchCase.stdin,
    });

    const processOk =
      runResult.exitCode === 0 && !runResult.timedOut && !runResult.killedBySandbox;
    const outputMatches =
      normalizeOutput(runResult.stdout) === normalizeOutput(benchCase.expectedStdout);

    return {
      compilePassed: true,
      testPassed: processOk && outputMatches,
      patchValid: true,
      iterations: 1,
      latencyMs: Date.now() - startMs,
      model: usedModel,
    };
  } finally {
    if (compileResult) {
      await compileResult.cleanup().catch(() => {});
    }
  }
}

async function runClosedLoopAgent(
  benchCase: BenchmarkCase,
  authHeaders: AiRequestAuthHeaders,
  model: string,
  maxIterations: number
): Promise<ConditionResult> {
  const startMs = Date.now();
  const fileName = `${benchCase.id}.cpp`;
  const steps: AgentTraceStep[] = [];
  let verified = false;
  let compilePassed = false;
  let patchValid = false;
  let iterationsUsed = 0;
  let usedModel = model;
  let agentError: string | undefined;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 180_000);

  try {
    await runCompilerVerifiedRepairAgent(
      {
        fileName,
        code: benchCase.buggyCode,
        language: 'cpp',
        stdin: benchCase.stdin,
        expectedOutput: benchCase.expectedStdout,
        userGoal: `Fix the bug (${benchCase.title}) so the program compiles cleanly and outputs the exact expected stdout.`,
        maxIterations,
        provider: 'gemini',
        model,
      },
      authHeaders,
      controller.signal,
      (event: AgentRepairEvent) => {
        if (event.type === 'trace_step') {
          steps.push(event.step);
          if (event.step.type === 'patch' && event.step.status === 'passed') {
            patchValid = true;
          }
          if (event.step.type === 'compile' && event.step.status !== 'running') {
            compilePassed = event.step.status === 'passed';
          }
        } else if (event.type === 'verified_patch') {
          patchValid = true;
          compilePassed = event.compilePassed;
          verified = event.compilePassed && event.runtimePassed;
        } else if (event.type === 'error') {
          agentError = event.message;
        } else if (event.type === 'done') {
          usedModel = event.model || usedModel;
          iterationsUsed = event.iterationsUsed;
          if (event.verified) {
            verified = true;
          }
        }
      }
    );
  } catch (err) {
    agentError = err instanceof Error ? err.message : String(err);
  } finally {
    clearTimeout(timeout);
  }

  return {
    compilePassed,
    testPassed: verified,
    patchValid,
    iterations: Math.max(1, iterationsUsed),
    latencyMs: Date.now() - startMs,
    model: usedModel,
    error: agentError,
  };
}

async function withRateLimitRetry<T extends ConditionResult>(
  label: string,
  fn: () => Promise<T>,
  maxRetries = 2
): Promise<T> {
  let attempt = 0;
  while (true) {
    const result = await fn();
    if (!result.error || !isRateLimitError(result.error) || attempt >= maxRetries) {
      return result;
    }
    attempt += 1;
    const waitMs = 4000 * attempt;
    console.warn(`  [retry ${attempt}/${maxRetries}] ${label} hit rate/quota limit; waiting ${waitMs}ms...`);
    await sleep(waitMs);
  }
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function aggregateCondition(results: ConditionResult[]): AggregateMetrics {
  const totalCases = results.length;
  if (totalCases === 0) {
    return {
      totalCases: 0,
      compilePassCount: 0,
      compilePassRatePct: 0,
      testPassCount: 0,
      testPassRatePct: 0,
      patchValidCount: 0,
      patchValidRatePct: 0,
      avgIterations: 0,
      avgLatencyMs: 0,
    };
  }

  const compilePassCount = results.filter((r) => r.compilePassed).length;
  const testPassCount = results.filter((r) => r.testPassed).length;
  const patchValidCount = results.filter((r) => r.patchValid).length;
  const avgIterations =
    results.reduce((acc, r) => acc + r.iterations, 0) / totalCases;
  const avgLatencyMs =
    results.reduce((acc, r) => acc + r.latencyMs, 0) / totalCases;

  return {
    totalCases,
    compilePassCount,
    compilePassRatePct: round1((compilePassCount / totalCases) * 100),
    testPassCount,
    testPassRatePct: round1((testPassCount / totalCases) * 100),
    patchValidCount,
    patchValidRatePct: round1((patchValidCount / totalCases) * 100),
    avgIterations: round1(avgIterations),
    avgLatencyMs: Math.round(avgLatencyMs),
  };
}

function formatDelta(agentVal: number, baseVal: number, suffix = '%'): string {
  const diff = round1(agentVal - baseVal);
  const sign = diff > 0 ? '+' : '';
  return `${sign}${diff}${suffix}`;
}

function buildMarkdownReport(data: BenchmarkReportData): string {
  const b = data.aggregate.baseline;
  const a = data.aggregate.agent;

  const lines: string[] = [
    '# C++ Bug-Repair Benchmark Report',
    '',
    `- **Generated:** ${data.generatedAt}`,
    `- **Dataset:** \`evals/datasets/cpp_bug_bench.json\` (${data.totalCases} self-contained C++20 cases across 4 categories)`,
    `- **Model:** \`${data.model}\``,
    `- **Agent Loop Budget:** \`maxIterations = ${data.maxIterations}\` (up to ${data.maxIterations - 1} LLM repair turns + final GCC/sandbox verification pass)`,
    '',
    '## Aggregate Comparison',
    '',
    '| Metric | Baseline (Single-Shot LLM) | Closed-Loop Verified Agent | Delta |',
    '|---|---:|---:|---:|',
    `| **Compile Pass Rate** | ${b.compilePassRatePct.toFixed(1)}% (${b.compilePassCount}/${b.totalCases}) | ${a.compilePassRatePct.toFixed(1)}% (${a.compilePassCount}/${a.totalCases}) | ${formatDelta(a.compilePassRatePct, b.compilePassRatePct, ' pp')} |`,
    `| **Test Pass Rate (End-to-End)** | ${b.testPassRatePct.toFixed(1)}% (${b.testPassCount}/${b.totalCases}) | ${a.testPassRatePct.toFixed(1)}% (${a.testPassCount}/${a.totalCases}) | ${formatDelta(a.testPassRatePct, b.testPassRatePct, ' pp')} |`,
    `| **Patch Valid Rate** | ${b.patchValidRatePct.toFixed(1)}% (${b.patchValidCount}/${b.totalCases}) | ${a.patchValidRatePct.toFixed(1)}% (${a.patchValidCount}/${a.totalCases}) | ${formatDelta(a.patchValidRatePct, b.patchValidRatePct, ' pp')} |`,
    `| **Avg Iterations** | ${b.avgIterations.toFixed(1)} | ${a.avgIterations.toFixed(1)} | ${formatDelta(a.avgIterations, b.avgIterations, '')} |`,
    `| **Avg Latency (ms)** | ${b.avgLatencyMs} ms | ${a.avgLatencyMs} ms | ${formatDelta(a.avgLatencyMs, b.avgLatencyMs, ' ms')} |`,
    '',
    '## Category Breakdown',
    '',
    '| Category | Cases | Baseline Compile | Agent Compile | Baseline Test Pass | Agent Test Pass | Agent Avg Iter |',
    '|---|---:|---:|---:|---:|---:|---:|',
  ];

  for (const cat of data.categories) {
    if (cat.totalCases === 0) continue;
    lines.push(
      `| **${CATEGORY_LABELS[cat.category]}** (\`${cat.category}\`) | ${cat.totalCases} | ${cat.baseline.compilePassRatePct.toFixed(1)}% (${cat.baseline.compilePassCount}/${cat.totalCases}) | ${cat.agent.compilePassRatePct.toFixed(1)}% (${cat.agent.compilePassCount}/${cat.totalCases}) | ${cat.baseline.testPassRatePct.toFixed(1)}% (${cat.baseline.testPassCount}/${cat.totalCases}) | ${cat.agent.testPassRatePct.toFixed(1)}% (${cat.agent.testPassCount}/${cat.totalCases}) | ${cat.agent.avgIterations.toFixed(1)} |`
    );
  }

  lines.push(
    '',
    '## Per-Case Results',
    '',
    '| ID | Category | Difficulty | Title | Baseline (Patch / Compile / Test) | Agent (Patch / Compile / Test) | Agent Iter | Baseline ms | Agent ms |',
    '|---|---|---|---|---|---|---:|---:|---:|'
  );

  const mark = (ok: boolean) => (ok ? 'PASS' : 'FAIL');
  for (const c of data.cases) {
    lines.push(
      `| \`${c.id}\` | \`${c.category}\` | ${c.difficulty} | ${c.title} | ${mark(c.baseline.patchValid)} / ${mark(c.baseline.compilePassed)} / **${mark(c.baseline.testPassed)}** | ${mark(c.agent.patchValid)} / ${mark(c.agent.compilePassed)} / **${mark(c.agent.testPassed)}** | ${c.agent.iterations} | ${c.baseline.latencyMs} | ${c.agent.latencyMs} |`
    );
  }

  lines.push(
    '',
    '## Methodology',
    '',
    '- **Baseline (Single-Shot LLM):** Receives the buggy C++ file, stdin, and expected stdout in a single `streamAiResponse` call without compiler SARIF diagnostics or sandbox runtime output. Extracted `SEARCH/REPLACE` blocks are applied via `applySearchReplacePatch` and evaluated with `compileCpp` + `runInSandbox`.',
    '- **Closed-Loop Verified Agent:** Executes `runCompilerVerifiedRepairAgent` (`maxIterations: 4`), running `g++` (SARIF 2.1.0 diagnostics) and the OS sandbox in a bounded loop, feeding exact compiler/runtime failures and output diffs back to the model until the compiled binary exits `0` and matches `expectedStdout` verbatim.',
    '- **Dataset Integrity:** All 20 benchmark cases were pre-verified to fail either `g++` compilation or runtime stdout matching prior to repair.',
    ''
  );

  return lines.join('\n');
}

async function main(): Promise<void> {
  const { limit, delayMs, model: cliModel } = parseArgs(process.argv.slice(2));
  const config = loadServerConfig();
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    console.error('Error: GEMINI_API_KEY is not set in .env or environment.');
    process.exit(1);
  }

  const rawDataset = fs.readFileSync(DATASET_PATH, 'utf8');
  const allCases = JSON.parse(rawDataset) as BenchmarkCase[];
  const selectedCases = limit ? allCases.slice(0, limit) : allCases;
  const model = cliModel || process.env.GEMINI_MODEL?.trim() || config.defaultGeminiModel;
  const maxIterations = 4;

  const authHeaders: AiRequestAuthHeaders = {
    geminiApiKey: apiKey,
    allowServerKeys: true,
  };

  console.log(
    `Running C++ Bug-Repair Benchmark: ${selectedCases.length}/${allCases.length} cases | model=${model} | maxIterations=${maxIterations} | delayMs=${delayMs}`
  );

  const results: CaseEvalResult[] = [];

  for (let i = 0; i < selectedCases.length; i += 1) {
    const benchCase = selectedCases[i];
    console.log(`\n[${i + 1}/${selectedCases.length}] ${benchCase.id} (${benchCase.category}) — ${benchCase.title}`);

    const baseline = await withRateLimitRetry(`${benchCase.id}:baseline`, () =>
      runSingleShotBaseline(benchCase, authHeaders, model)
    );
    console.log(
      `  Baseline: patch=${baseline.patchValid} compile=${baseline.compilePassed} test=${baseline.testPassed} (${baseline.latencyMs}ms)${baseline.error ? ` err=${baseline.error}` : ''}`
    );

    if (delayMs > 0) {
      await sleep(Math.min(delayMs, 1000));
    }

    const agent = await withRateLimitRetry(`${benchCase.id}:agent`, () =>
      runClosedLoopAgent(benchCase, authHeaders, model, maxIterations)
    );
    console.log(
      `  Agent:    patch=${agent.patchValid} compile=${agent.compilePassed} test=${agent.testPassed} iter=${agent.iterations} (${agent.latencyMs}ms)${agent.error ? ` err=${agent.error}` : ''}`
    );

    results.push({
      id: benchCase.id,
      category: benchCase.category,
      title: benchCase.title,
      difficulty: benchCase.difficulty,
      baseline,
      agent,
    });

    if (delayMs > 0 && i < selectedCases.length - 1) {
      await sleep(delayMs);
    }
  }

  const aggregate = {
    baseline: aggregateCondition(results.map((r) => r.baseline)),
    agent: aggregateCondition(results.map((r) => r.agent)),
  };

  const categories: CategoryBreakdown[] = CATEGORIES.map((category) => {
    const catCases = results.filter((r) => r.category === category);
    return {
      category,
      totalCases: catCases.length,
      baseline: aggregateCondition(catCases.map((r) => r.baseline)),
      agent: aggregateCondition(catCases.map((r) => r.agent)),
    };
  });

  const resolvedModel =
    results.find((r) => r.agent.model)?.agent.model ||
    results.find((r) => r.baseline.model)?.baseline.model ||
    model;

  const reportData: BenchmarkReportData = {
    generatedAt: new Date().toISOString(),
    datasetPath: 'evals/datasets/cpp_bug_bench.json',
    totalCases: results.length,
    model: resolvedModel,
    maxIterations,
    aggregate,
    categories,
    cases: results,
  };

  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  fs.writeFileSync(LATEST_JSON_PATH, `${JSON.stringify(reportData, null, 2)}\n`, 'utf8');
  const markdown = buildMarkdownReport(reportData);
  fs.writeFileSync(REPORT_MD_PATH, markdown, 'utf8');

  console.log('\n=== Benchmark Summary ===');
  console.log(
    `Baseline: Compile ${aggregate.baseline.compilePassRatePct}% | Test ${aggregate.baseline.testPassRatePct}% | PatchValid ${aggregate.baseline.patchValidRatePct}% | AvgIter ${aggregate.baseline.avgIterations} | AvgLatency ${aggregate.baseline.avgLatencyMs}ms`
  );
  console.log(
    `Agent:    Compile ${aggregate.agent.compilePassRatePct}% | Test ${aggregate.agent.testPassRatePct}% | PatchValid ${aggregate.agent.patchValidRatePct}% | AvgIter ${aggregate.agent.avgIterations} | AvgLatency ${aggregate.agent.avgLatencyMs}ms`
  );
  console.log(`Wrote ${LATEST_JSON_PATH}`);
  console.log(`Wrote ${REPORT_MD_PATH}`);
}

main().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
