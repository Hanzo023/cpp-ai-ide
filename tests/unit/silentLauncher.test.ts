import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../..');
const SCRIPTS_DIR = path.join(REPO_ROOT, 'scripts');
const PS_SCRIPT = path.join(SCRIPTS_DIR, 'dev-silent.ps1');
const VBS_SCRIPT = path.join(SCRIPTS_DIR, 'dev-silent.vbs');
const CMD_SCRIPT = path.join(SCRIPTS_DIR, 'dev-silent.cmd');
const isWindows = process.platform === 'win32';

const tempDirs: string[] = [];

function createTempWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'silent-launcher-test-'));
  tempDirs.push(dir);
  return dir;
}

function runPsAction(
  action: 'status' | 'stop',
  workspaceRoot: string
): { stdout: string; parsed: Record<string, unknown> } {
  const stdout = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      PS_SCRIPT,
      '-Action',
      action,
      '-WorkspaceRoot',
      workspaceRoot,
      '-Json',
    ],
    { encoding: 'utf8', windowsHide: true }
  );
  return {
    stdout,
    parsed: JSON.parse(stdout.trim()) as Record<string, unknown>,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Windows silent dev launcher', () => {
  it('provides all launcher scripts and ignores logs in .gitignore', () => {
    expect(fs.existsSync(PS_SCRIPT)).toBe(true);
    expect(fs.existsSync(VBS_SCRIPT)).toBe(true);
    expect(fs.existsSync(CMD_SCRIPT)).toBe(true);

    const gitignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');
    expect(gitignore).toMatch(/^logs\/$/m);
  });

  it('wires dev:silent, dev:stop, and dev:status in package.json without altering dev scripts', () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')
    ) as { scripts: Record<string, string> };

    expect(pkg.scripts['dev']).toContain('concurrently');
    expect(pkg.scripts['server:dev']).toContain('tsx watch server/index.ts');
    expect(pkg.scripts['client:dev']).toBe('vite');

    expect(pkg.scripts['dev:silent']).toContain('wscript');
    expect(pkg.scripts['dev:silent']).toContain('scripts/dev-silent.vbs');
    expect(pkg.scripts['dev:stop']).toContain('scripts/dev-silent.ps1');
    expect(pkg.scripts['dev:stop']).toContain('-Action stop');
    expect(pkg.scripts['dev:status']).toContain('scripts/dev-silent.ps1');
    expect(pkg.scripts['dev:status']).toContain('-Action status');
  });

  it('configures dev-silent.vbs and dev-silent.cmd for hidden windowless startup', () => {
    const vbs = fs.readFileSync(VBS_SCRIPT, 'utf8');
    expect(vbs).toContain('WScript.Shell');
    expect(vbs).toContain('Run cmd, 0, False');
    expect(vbs).toContain('dev-silent.ps1');
    expect(vbs).toContain('-WindowStyle Hidden');

    const cmd = fs.readFileSync(CMD_SCRIPT, 'utf8');
    expect(cmd).toContain('wscript //B //Nologo');
    expect(cmd).toContain('dev-silent.vbs');
    expect(cmd).toContain('dev-silent.ps1');
  });

  it.runIf(isWindows)('parses dev-silent.ps1 with zero PowerShell syntax errors', () => {
    const parseCheck = `
      $errors = $null
      $tokens = $null
      [void][System.Management.Automation.Language.Parser]::ParseFile('${PS_SCRIPT.replace(/'/g, "''")}', [ref]$tokens, [ref]$errors)
      if ($errors.Count -gt 0) {
        $errors | ForEach-Object { $_.Message } | Write-Error
        exit 1
      }
      Write-Output "PARSE_OK"
    `;
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', parseCheck],
      { encoding: 'utf8', windowsHide: true }
    );
    expect(out.trim()).toBe('PARSE_OK');
  });

  it.runIf(isWindows)('reports stopped status safely when not running', () => {
    const tempWs = createTempWorkspace();
    const { parsed } = runPsAction('status', tempWs);

    expect(parsed.action).toBe('status');
    expect(parsed.status).toBe('stopped');
    expect(parsed.running).toBe(false);
    expect(parsed.pid).toBeNull();
    expect(parsed.logExists).toBe(false);
  });

  it.runIf(isWindows)('handles stop safely when not running and cleans up stale PID metadata', () => {
    const tempWs = createTempWorkspace();

    const firstStop = runPsAction('stop', tempWs);
    expect(firstStop.parsed.action).toBe('stop');
    expect(firstStop.parsed.stopped).toBe(true);
    expect(firstStop.parsed.wasRunning).toBe(false);

    const logsDir = path.join(tempWs, 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const statePath = path.join(logsDir, 'dev-server.json');
    fs.writeFileSync(
      statePath,
      JSON.stringify({ pid: 999999, startedAt: new Date().toISOString() }),
      'utf8'
    );

    const staleStop = runPsAction('stop', tempWs);
    expect(staleStop.parsed.stopped).toBe(true);
    expect(staleStop.parsed.wasRunning).toBe(false);
    expect(staleStop.parsed.staleCleaned).toBe(true);
    expect(fs.existsSync(statePath)).toBe(false);
  });

  it.runIf(isWindows)('cleans up stale PID metadata during status check', () => {
    const tempWs = createTempWorkspace();
    const logsDir = path.join(tempWs, 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const statePath = path.join(logsDir, 'dev-server.json');
    fs.writeFileSync(
      statePath,
      JSON.stringify({ pid: 999999, startedAt: new Date().toISOString() }),
      'utf8'
    );

    const { parsed } = runPsAction('status', tempWs);
    expect(parsed.running).toBe(false);
    expect(parsed.status).toBe('stopped');
    expect(parsed.staleCleaned).toBe(true);
    expect(fs.existsSync(statePath)).toBe(false);
  });

  it.runIf(isWindows)('rejects reused PIDs belonging to unrelated processes during status and stop', () => {
    const tempWs = createTempWorkspace();
    const logsDir = path.join(tempWs, 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const statePath = path.join(logsDir, 'dev-server.json');

    // Point state at the live Vitest/Node PID so an unguarded PID check would falsely match it.
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        pid: process.pid,
        startedAt: new Date(Date.now() - 86_400_000).toISOString(),
      }),
      'utf8'
    );

    const statusRes = runPsAction('status', tempWs);
    expect(statusRes.parsed.running).toBe(false);
    expect(statusRes.parsed.status).toBe('stopped');
    expect(statusRes.parsed.staleCleaned).toBe(true);
    expect(fs.existsSync(statePath)).toBe(false);

    fs.writeFileSync(
      statePath,
      JSON.stringify({
        pid: process.pid,
        processName: 'cmd',
        processStartTime: new Date(Date.now() - 86_400_000).toISOString(),
      }),
      'utf8'
    );

    const stopRes = runPsAction('stop', tempWs);
    expect(stopRes.parsed.stopped).toBe(true);
    expect(stopRes.parsed.wasRunning).toBe(false);
    expect(stopRes.parsed.staleCleaned).toBe(true);
    expect(fs.existsSync(statePath)).toBe(false);
  });
});
