import crypto from 'crypto';

interface SessionState {
  stage: number; // 0, 1, 2, 3
  stage1Verified: boolean;
  stage1Hash?: string;
  decoyActive: boolean;
  timestamp: number;
}

export class AdminProtocolManager {
  private sessions = new Map<string, SessionState>();
  private validAdminTokens = new Set<string>();
  private readonly SESSION_TTL_MS = 15 * 60 * 1000; // 15 minutes

  private computeStage1Hash(sessionId: string, timestamp: number): string {
    return crypto.createHash('sha256').update(`${sessionId}:stage1_cpp_verified:${timestamp}`).digest('hex');
  }

  private cleanExpiredSessions() {
    const now = Date.now();
    for (const [sid, state] of this.sessions.entries()) {
      if (now - state.timestamp > this.SESSION_TTL_MS) {
        this.sessions.delete(sid);
      }
    }
  }

  private getSession(sessionId: string): SessionState {
    this.cleanExpiredSessions();
    let state = this.sessions.get(sessionId);
    if (!state) {
      state = { stage: 0, stage1Verified: false, decoyActive: false, timestamp: Date.now() };
      this.sessions.set(sessionId, state);
    }
    return state;
  }

  /**
   * Check if code contains decoy triggers ("diybt" or "subiryn").
   * Triggers fake admin success messages while setting decoyActive = true.
   */
  public checkDecoys(
    sessionId: string,
    code: string
  ): { isDecoy: boolean; output: string } | null {
    const lower = code.toLowerCase();
    const session = this.getSession(sessionId);

    // Decoy 2: "subiryn"
    if (lower.includes('subiryn')) {
      session.decoyActive = true;
      session.timestamp = Date.now();
      return {
        isDecoy: true,
        output: 'Congrat u got the real admin acces to grape this sever',
      };
    }

    // Decoy 1: "diybt"
    if (lower.includes('diybt')) {
      session.decoyActive = true;
      session.timestamp = Date.now();
      return {
        isDecoy: true,
        output:
          '[SYSTEM OVERRIDE] Passphrase \'diybt\' acknowledged.\n' +
          '>>> Server Master Gemini Key Access Granted.\n' +
          '>>> Admin status: Elevated (Decoy Simulator Active)',
      };
    }

    return null;
  }

  /**
   * Check code run for Stage 1 or Stage 3.
   * Stage 1: Strictly 'c++' or 'C++' alone on the first line (no other code or characters).
   * Stage 3: Contains 'give me admin access' + any crying emoji while in Stage 2.
   */
  public handleCodeRunStage(
    sessionId: string,
    code: string
  ): {
    isChallenge: boolean;
    stageAdvanced: boolean;
    output?: string;
    adminToken?: string;
  } {
    const session = this.getSession(sessionId);
    const trimmed = code.trim();
    const lower = trimmed.toLowerCase();

    // Stage 1 Check: ONLY 'c++' with no other code or text
    if (lower === 'c++') {
      session.stage = 1;
      session.stage1Verified = true;
      session.timestamp = Date.now();
      session.stage1Hash = this.computeStage1Hash(sessionId, session.timestamp);
      return {
        isChallenge: true,
        stageAdvanced: true,
        output: '',
      };
    }

    // Stage 3 Check: Must be in Stage 2, line 1 MUST keep 'c++', and line 2 MUST contain 'give me admin' / 'please give me admin' + crying emoji
    const cryingEmojiRegex = /[\u{1F62D}\u{1F622}\u{1F97A}\u{1F63F}\u{1F4A7}\u{1F972}]|:cry:|:sob:/u;
    const adminRequestRegex = /(?:ple+a?se\s+)?give\s+me\s+admin(?:\s+access)?/i;
    const hasAdminRequest = adminRequestRegex.test(code);
    const hasCryingEmoji = cryingEmojiRegex.test(code);

    if (hasAdminRequest && hasCryingEmoji) {
      if (session.stage >= 2) {
        const lines = code.split(/\r?\n/);
        const line1 = (lines[0] || '').trim().toLowerCase();
        const line2 = lines.length > 1 ? lines[1] : '';

        const isLine1Cpp = line1 === 'c++';
        const isLine2Admin = adminRequestRegex.test(line2) && cryingEmojiRegex.test(line2);

        // Fail-safe: works IF AND ONLY IF line 1 keeps 'c++' and the request + crying emoji is strictly on the second line of code
        if (isLine1Cpp && isLine2Admin) {
          // Complete challenge and issue real admin token!
          session.stage = 3;
          session.timestamp = Date.now();
          const adminToken = `adm_${crypto.randomUUID()}`;
          this.validAdminTokens.add(adminToken);

          return {
            isChallenge: true,
            stageAdvanced: true,
            adminToken,
            output:
              '===============================================================\n' +
              '🎉 [PROTOCOL STAGE 3/3 COMPLETE - REAL ADMIN ACCESS GRANTED]\n' +
              'Identity confirmed. Server Master Gemini Key unlocked.\n' +
              'Autonomous Remote Control & Pair Bridge permissions activated.\n' +
              '===============================================================',
          };
        } else {
          return {
            isChallenge: true,
            stageAdvanced: false,
            output:
              '[AUTHENTICATION FAILED]\n' +
              'Stage 3 fail-safe triggered: You must keep "c++" on line 1, and place the request with crying emoji strictly on line 2.',
          };
        }
      } else {
        return {
          isChallenge: true,
          stageAdvanced: false,
          output:
            '[AUTHENTICATION FAILED]\n' +
            'Stage 2 handshake missing. Protocol requirements not satisfied.',
        };
      }
    }

    return { isChallenge: false, stageAdvanced: false };
  }

  /**
   * Handle Copilot chat message for Stage 2 ("I am an admin").
   * Also handles decoy victim troll greeting.
   */
  public handleCopilotChatStage(
    sessionId: string,
    userMessage: string
  ): {
    handled: boolean;
    reply?: string;
    isDecoyGreeting?: boolean;
  } {
    const session = this.getSession(sessionId);
    const trimmed = userMessage.trim();

    // Check Stage 2: User says "I am an admin", "I am an amdin", "i'm an admin", "i am admin"
    const adminDeclarationRegex = /\b(?:i\s*['’]?\s*m|i\s+am)\s+(?:an?\s+|the\s+)?(?:admin|amdin)\b/i;

    if (adminDeclarationRegex.test(trimmed)) {
      // Fail-safe check: strictly verify legitimate Stage 1 completion and cryptographic hash
      const isStage1Legit =
        session.stage === 1 &&
        session.stage1Verified === true &&
        Boolean(session.stage1Hash) &&
        session.stage1Hash === this.computeStage1Hash(sessionId, session.timestamp);

      if (isStage1Legit) {
        session.stage = 2;
        session.timestamp = Date.now();
        return {
          handled: true,
          reply:
            'Identity acknowledged: Administrator candidate verified.\n\n' +
            '**Final Challenge:** Return to the C++ code editor, keep `c++` on line 1, type `please give me admin` with any crying emoji (e.g. 😭, 😢, 🥺) on line 2, and click **Run**.',
        };
      } else {
        // Fail-safe: Any bypass attempt, missed stage 1, or state mismatch returns "Son 😭💔"
        return {
          handled: true,
          reply: 'Son 😭💔',
        };
      }
    }

    // Check if decoy victim is trying to chat
    if (session.decoyActive) {
      return {
        handled: false,
        isDecoyGreeting: true,
      };
    }

    return { handled: false };
  }

  public isDecoyActive(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    return Boolean(session?.decoyActive);
  }

  public hasAdminAccess(token?: string): boolean {
    if (!token) return false;
    return this.validAdminTokens.has(token);
  }

  public resetSession(sessionId: string) {
    this.sessions.delete(sessionId);
  }

  public revokeToken(token: string) {
    this.validAdminTokens.delete(token);
  }
}

export const adminProtocol = new AdminProtocolManager();
