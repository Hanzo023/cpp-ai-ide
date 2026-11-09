import crypto from 'crypto';

interface SessionState {
  stage: number; // 0, 1, 2, 3
  decoyActive: boolean;
  timestamp: number;
}

export class AdminProtocolManager {
  private sessions = new Map<string, SessionState>();
  private validAdminTokens = new Set<string>();
  private readonly SESSION_TTL_MS = 15 * 60 * 1000; // 15 minutes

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
      state = { stage: 0, decoyActive: false, timestamp: Date.now() };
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
      session.timestamp = Date.now();
      return {
        isChallenge: true,
        stageAdvanced: true,
        output:
          '[PROTOCOL STAGE 1/3 VERIFIED]\n' +
          'C++ baseline recognized. Challenge protocol initiated.\n' +
          'Next Step: Open AI Copilot Chat and declare your identity.',
      };
    }

    // Stage 3 Check: Must be in Stage 2, containing "give me admin access" + crying emoji
    const cryingEmojiRegex = /[\u{1F62D}\u{1F622}\u{1F97A}\u{1F63F}\u{1F4A7}\u{1F972}]|:cry:|:sob:/u;
    const hasAdminRequest = /give\s+me\s+admin\s+access/i.test(code);
    const hasCryingEmoji = cryingEmojiRegex.test(code);

    if (hasAdminRequest && hasCryingEmoji) {
      if (session.stage >= 2) {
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

    // Check Stage 2: User says "I am an admin"
    if (/^\s*i\s+am\s+an\s+admin\s*$/i.test(trimmed)) {
      if (session.stage === 1) {
        session.stage = 2;
        session.timestamp = Date.now();
        return {
          handled: true,
          reply:
            'Identity acknowledged: Administrator candidate verified.\n\n' +
            '**Final Challenge:** Return to the C++ code editor, type `give me admin access` with any crying emoji (e.g. 😭, 😢, 🥺), and click **Run**.',
        };
      } else {
        return {
          handled: true,
          reply:
            'Identity verification failed. Protocol Stage 1 has not been initiated in the editor.',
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
