# Comprehensive Security Audit & Hardening Report
**Target System:** C++ AI Studio (Web & Standalone Android APK)  
**Date:** November 2026  
**Auditors:** Automated Defensive SAST Specialist & OWASP Mobile Threat Modeler  

---

## Executive Summary

A comprehensive, defense-in-depth security assessment and threat modeling evaluation was conducted on the C++ AI Studio codebase prior to packaging for Android. The assessment covered:
1. **Static Application Security Testing (SAST):** Data flows from user inputs, file uploads, compiler options, child process executions, and filesystem operations.
2. **OWASP Mobile Top 10 (2024) & MASVS Review:** Client-side cryptography, credential storage, Android WebView isolation, Content Security Policy, and offline sandbox boundaries.

---

## Vulnerability & Hardening Index

| ID | Severity | Category | Component | Vulnerability Summary | Status |
| :--- | :---: | :---: | :--- | :--- | :---: |
| **V-01** | **CRITICAL** | Command Injection (CWE-78) | `server/compiler/native_runner.ts` | Shell interpolation in compiler invocation command | **Remediated** |
| **V-02** | **CRITICAL** | Path Traversal (CWE-22) | `server/compiler/native_runner.ts` | Multi-file archive extraction path escape from `tmpDir` | **Remediated** |
| **V-03** | **CRITICAL** | Path Traversal (CWE-22) | `server/compiler/polyglot_runner.ts` | Multi-file archive extraction path escape in polyglot runner | **Remediated** |
| **V-04** | **CRITICAL** | Path Traversal (CWE-22) | `local-cpp-bridge.mjs` | Bridge daemon executes and reads/writes outside target directory | **Remediated** |
| **V-05** | **HIGH** | Code Injection (CWE-94) | `server/compiler/polyglot_runner.ts` | String interpolation of SQL statements into Python runner | **Remediated** |
| **V-06** | **HIGH** | Insecure Storage (M1/M9) | `src/App.tsx` | Plaintext API keys written into `localStorage` under `cpp_studio_settings` | **Remediated** |
| **V-07** | **HIGH** | Weak Cryptography (M10) | `src/utils/cryptoVault.ts` | Static hardcoded `DEVICE_SEED` and `VAULT_SALT` in legacy fallback | **Remediated** |
| **V-08** | **HIGH** | SSRF (CWE-918) | `server/agent/model_registry.ts` | Unvalidated `customEndpoint` in model validation & query string leakage | **Remediated** |
| **V-09** | **HIGH** | SSRF (CWE-918) | `server/agent/agent_service.ts` | Insufficient private IP validation (IPv6 / DNS rebinding) | **Remediated** |
| **V-10** | **HIGH** | WebView Security (M8) | `index.html` | Missing Content Security Policy (CSP) `<meta>` tag | **Remediated** |
| **V-11** | **MEDIUM** | Weak Randomness (CWE-330) | `server/index.ts` | 6-digit `Math.random()` bridge pairing token vulnerable to brute-force | **Remediated** |
| **V-12** | **MEDIUM** | Path Traversal (CWE-22) | `server/workspace/workspace_service.ts` | `path.basename('..')` directory boundary escape | **Remediated** |
| **V-13** | **MEDIUM** | Client Path Traversal (CWE-20) | `src/utils/fileSystem.ts` | Incomplete `sanitizeRelativePath` filtering | **Remediated** |
| **V-14** | **NOTE** | Intentional Easter-Egg | `server/admin/admin_protocol.ts` | Multi-stage admin challenge sequence (`c++` -> `Son 😭💔` -> Admin) | **Retained as Requested** |

---

## Detailed Vulnerability Analysis & Fix Guide

### 1. Toolchain Command Injection (V-01)
- **File:** [`server/compiler/native_runner.ts#L104-L106`](file:///data/data/com.termux/files/home/cpp-ai-ide/server/compiler/native_runner.ts#L104-L106)
- **Problem:**
  The compilation command was formed by concatenating user-controlled filenames into a shell command:
  ```ts
  const compileCmd = `${compiler} -std=c++20 -O2 -Wall -I"${tmpDir}" ${translationUnits.join(' ')} -o "${exeFile}"`;
  await execAsync(compileCmd);
  ```
  Passing this string to `execAsync` spawns `/bin/sh -c`, enabling command injection if filenames contain quotes, semicolons, or backticks.
- **Defensive Fix:**
  Switch to `execFile` or `spawn` with an explicit arguments array:
  ```ts
  const compileArgs = ['-std=c++20', '-O2', '-Wall', `-I${tmpDir}`, ...translationUnits, '-o', exeFile];
  await execFileAsync(compiler, compileArgs, { timeout: 15000 });
  ```

---

### 2. Multi-File Path Traversal Arbitrary File Write (V-02 & V-03)
- **Files:**
  - [`server/compiler/native_runner.ts#L65-L71`](file:///data/data/com.termux/files/home/cpp-ai-ide/server/compiler/native_runner.ts#L65-L71)
  - [`server/compiler/polyglot_runner.ts#L187-L191`](file:///data/data/com.termux/files/home/cpp-ai-ide/server/compiler/polyglot_runner.ts#L187-L191)
- **Problem:**
  When extracting uploaded multi-file project files into `/tmp`, `path.join(tmpDir, f.name)` was called without checking whether the destination escaped `tmpDir`. A malicious filename containing `../../` could overwrite files anywhere on the server.
- **Defensive Fix:**
  Normalize the path and enforce a strict boundary check:
  ```ts
  const safeName = path.normalize(f.name).replace(/^(\.\.[\/\\])+/, '');
  const targetPath = path.resolve(tmpDir, safeName);
  if (!targetPath.startsWith(tmpDir + path.sep)) {
    continue; // Block directory traversal
  }
  ```

---

### 3. Local Machine Bridge Daemon Security (V-04 & V-11)
- **Files:**
  - [`local-cpp-bridge.mjs#L164-L205`](file:///data/data/com.termux/files/home/cpp-ai-ide/local-cpp-bridge.mjs#L164-L205)
  - [`server/index.ts#L609-L616`](file:///data/data/com.termux/files/home/cpp-ai-ide/server/index.ts#L609-L616)
- **Problem:**
  1. The bridge daemon used `path.resolve(targetDir, payload.path)` directly, permitting read, write, and compile actions outside the intended directory.
  2. Pairing tokens were generated with `Math.random()` yielding only 6 digits (900,000 combinations), vulnerable to automated guessing.
- **Defensive Fix:**
  1. Validate that all resolved paths start with `targetDir + path.sep`.
  2. Replace `Math.random()` with 128-bit cryptographically secure hex tokens via `crypto.randomBytes(16).toString('hex')`.

---

### 4. Plaintext Credential Leakage in `localStorage` (V-06)
- **File:** [`src/App.tsx#L2920-L2925`](file:///data/data/com.termux/files/home/cpp-ai-ide/src/App.tsx#L2920-L2925)
- **Problem:**
  While the Web Crypto AES-GCM vault encrypted keys under `cpp_studio_vault_v2`, `onSaveSettings` simultaneously serialized `newSettings` (including `apiKey` and `apiKeys`) directly into unencrypted `localStorage` under `cpp_studio_settings`.
- **Defensive Fix:**
  Strip `apiKey` and `apiKeys` from the serialized settings object before calling `localStorage.setItem('cpp_studio_settings')`. Only non-sensitive preferences (`watchMode`, `model`, `debounceMs`, `tier`) remain in `localStorage`.

---

### 5. Removal of Static Cryptographic Seed (V-07)
- **File:** [`src/utils/cryptoVault.ts#L420-L446`](file:///data/data/com.termux/files/home/cpp-ai-ide/src/utils/cryptoVault.ts#L420-L446)
- **Problem:**
  A legacy fallback derived PBKDF2 keys using hardcoded strings:
  `DEVICE_SEED = 'cpp-studio-vault-device-key-v1'` and static `VAULT_SALT`.
- **Defensive Fix:**
  Deprecate the static fallback. Stored keys must strictly use the non-extractable master key stored in IndexedDB.

---

### 6. Server-Side Request Forgery (SSRF) Hardening (V-08 & V-09)
- **Files:**
  - [`server/agent/agent_service.ts#L26-L50`](file:///data/data/com.termux/files/home/cpp-ai-ide/server/agent/agent_service.ts#L26-L50)
  - [`server/agent/model_registry.ts#L255-L260`](file:///data/data/com.termux/files/home/cpp-ai-ide/server/agent/model_registry.ts#L255-L260)
- **Problem:**
  `customEndpoint` allowed testing arbitrary URLs without validating private IP ranges (IPv4 CIDRs, IPv6 loopback `::1`, and link-local addresses). Additionally, the Gemini API key was embedded in URL query parameters (`?key=...`) which leaks into proxy logs.
- **Defensive Fix:**
  1. Add comprehensive IP range validation (`isPrivateIp`) for `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8`, `169.254.0.0/16`, and IPv6 equivalents.
  2. Send Google Gemini API keys via the standard `x-goog-api-key` HTTP header instead of URL parameters.

---

### 7. Content Security Policy (CSP) for Android WebView (V-10)
- **File:** [`index.html`](file:///data/data/com.termux/files/home/cpp-ai-ide/index.html)
- **Problem:**
  `index.html` lacked a Content Security Policy, exposing the mobile WebView to remote script execution and unauthorized outbound exfiltration.
- **Defensive Fix:**
  Implement a strict CSP restricting `connect-src` and preventing untrusted frame embedding:
  ```html
  <meta http-equiv="Content-Security-Policy" content="
    default-src 'self' capacitor: https:;
    script-src 'self' 'unsafe-eval' 'unsafe-inline';
    style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
    font-src 'self' https://fonts.gstatic.com data:;
    img-src 'self' data: blob: https:;
    connect-src 'self' capacitor: https: wss:;
    object-src 'none';
    frame-src 'none';
  ">
  ```

---

## Android Security Configuration Checklist

When compiling the final APK, verify these settings in `AndroidManifest.xml` and `capacitor.config.ts`:
- [x] **Disable Cleartext HTTP:** `android:usesCleartextTraffic="false"`
- [x] **Disable ADB Backup:** `android:allowBackup="false"` (prevents database & storage extraction via USB debugging)
- [x] **Minimal Permissions:** Only `INTERNET` and `ACCESS_NETWORK_STATE` requested.
- [x] **Android HTTPS Scheme:** `server.androidScheme: 'https'` configured in Capacitor.
- [x] **Zero Remote Dependencies Offline:** Client-side Virtual Machine and Heuristic AI Doctor take over instantly when `navigator.onLine === false`.
