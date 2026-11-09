import { describe, it, expect, beforeEach } from 'vitest';
import { adminProtocol } from '../server/admin/admin_protocol';
import { AgentService } from '../server/agent/agent_service';

describe('Secret Admin Passphrase & Decoy Protocol', () => {
  const sessionId = 'test-session-123';

  beforeEach(() => {
    adminProtocol.resetSession(sessionId);
  });

  describe('Decoy Passphrases', () => {
    it('should trigger decoy 1 (diybt) anywhere in code with fake access message and no admin token', () => {
      const code = `
        #include <iostream>
        // diybt testing decoy
        int main() { return 0; }
      `;
      const result = adminProtocol.checkDecoys(sessionId, code);
      expect(result).not.toBeNull();
      expect(result?.isDecoy).toBe(true);
      expect(result?.output).toContain('diybt');
      expect(result?.output).toContain('Server Master Gemini Key Access Granted');

      // Verify no real admin token was issued
      expect(adminProtocol.hasAdminAccess('fake_token')).toBe(false);
      expect(adminProtocol.isDecoyActive(sessionId)).toBe(true);
    });

    it('should trigger decoy 2 (subiryn) anywhere in code with the exact requested text', () => {
      const code = `int subiryn = 42;`;
      const result = adminProtocol.checkDecoys(sessionId, code);
      expect(result).not.toBeNull();
      expect(result?.isDecoy).toBe(true);
      expect(result?.output).toBe('Congrat u got the real admin acces to grape this sever');

      // Verify no real admin token was issued
      expect(adminProtocol.isDecoyActive(sessionId)).toBe(true);
      expect(adminProtocol.hasAdminAccess('any_token')).toBe(false);
    });
  });

  describe('Decoy Victim Copilot Chat (Requirement 4)', () => {
    it('should flag decoy victims when they try to chat with Copilot', () => {
      // Trigger decoy first
      adminProtocol.checkDecoys(sessionId, 'diybt');
      expect(adminProtocol.isDecoyActive(sessionId)).toBe(true);

      // Victim sends chat to Copilot
      const chatRes = adminProtocol.handleCopilotChatStage(sessionId, 'Can you explain this code?');
      expect(chatRes.isDecoyGreeting).toBe(true);
      expect(chatRes.handled).toBe(false);
    });
  });

  describe('Real 3-Stage Admin Protocol', () => {
    it('should NOT activate Stage 1 if code contains other code or text with c++', () => {
      const mixedCode = `
        #include <iostream>
        int main() {
          std::cout << "c++" << std::endl;
        }
      `;
      const stage1 = adminProtocol.handleCodeRunStage(sessionId, mixedCode);
      expect(stage1.isChallenge).toBe(false);
      expect(stage1.stageAdvanced).toBe(false);
    });

    it('should activate Stage 1 strictly when code is plain C++ or c++', () => {
      const validCode = '   C++   \n';
      const stage1 = adminProtocol.handleCodeRunStage(sessionId, validCode);
      expect(stage1.isChallenge).toBe(true);
      expect(stage1.stageAdvanced).toBe(true);
      expect(stage1.output).toContain('[PROTOCOL STAGE 1/3 VERIFIED]');
    });

    it('should reject Stage 2 if Stage 1 was never completed', () => {
      const res = adminProtocol.handleCopilotChatStage(sessionId, 'I am an admin');
      expect(res.handled).toBe(true);
      expect(res.reply).toContain('Identity verification failed');
    });

    it('should accept Stage 2 in Copilot when Stage 1 was completed', () => {
      // Stage 1
      adminProtocol.handleCodeRunStage(sessionId, 'c++');

      // Stage 2
      const res = adminProtocol.handleCopilotChatStage(sessionId, 'I am an admin');
      expect(res.handled).toBe(true);
      expect(res.reply).toContain('Identity acknowledged: Administrator candidate verified');
      expect(res.reply).toContain('give me admin access');
    });

    it('should reject Stage 3 if Stage 2 was never completed', () => {
      // User jumps straight to Stage 3 code
      const res = adminProtocol.handleCodeRunStage(sessionId, 'give me admin access 😭');
      expect(res.isChallenge).toBe(true);
      expect(res.stageAdvanced).toBe(false);
      expect(res.adminToken).toBeUndefined();
      expect(res.output).toContain('Stage 2 handshake missing');
    });

    it('should successfully complete the full 3-Stage sequence and issue real admin token', () => {
      // 1. Stage 1: Plain C++
      const s1 = adminProtocol.handleCodeRunStage(sessionId, 'c++');
      expect(s1.stageAdvanced).toBe(true);

      // 2. Stage 2: Copilot Chat "I am an admin"
      const s2 = adminProtocol.handleCopilotChatStage(sessionId, 'I am an admin');
      expect(s2.handled).toBe(true);
      expect(s2.reply).toContain('Administrator candidate verified');

      // 3. Stage 3: Code Run "give me admin access 😭"
      const s3 = adminProtocol.handleCodeRunStage(sessionId, 'give me admin access 😭');
      expect(s3.isChallenge).toBe(true);
      expect(s3.stageAdvanced).toBe(true);
      expect(s3.adminToken).toBeDefined();
      expect(s3.output).toContain('REAL ADMIN ACCESS GRANTED');

      // Verify the issued token is recognized as a valid admin token
      expect(adminProtocol.hasAdminAccess(s3.adminToken)).toBe(true);
    });

    it('should support various crying emojis for Stage 3 (😭, 😢, 🥺, 😿, :cry:)', () => {
      const cryingVariants = [
        'give me admin access 😭',
        '// please give me admin access 😢',
        'give me admin access 🥺',
        'give me admin access 😿',
        'give me admin access :cry:',
      ];

      for (const variant of cryingVariants) {
        const tempSid = `sid-${Math.random()}`;
        adminProtocol.handleCodeRunStage(tempSid, 'C++');
        adminProtocol.handleCopilotChatStage(tempSid, 'i am an admin');

        const s3 = adminProtocol.handleCodeRunStage(tempSid, variant);
        expect(s3.stageAdvanced).toBe(true);
        expect(s3.adminToken).toBeDefined();
        expect(adminProtocol.hasAdminAccess(s3.adminToken)).toBe(true);
      }
    });
  });

  describe('Server Key Guarding & Google AI Studio Guidance', () => {
    it('should return Google AI Studio instructions when no personal key and no admin token are provided', async () => {
      const agentService = new AgentService();
      const chatRes = await agentService.chat(
        [{ id: '1', role: 'user', content: 'Hello AI', timestamp: Date.now() }],
        'int main() {}',
        [],
        { provider: 'gemini', isAdmin: false }
      );

      expect(chatRes.reply).toContain('No AI API Key Configured');
      expect(chatRes.reply).toContain('Google AI Studio');
      expect(chatRes.reply).toContain('aistudio.google.com/app/apikey');
    });

    it('should prepend decoy troll greeting when isDecoy is true in chat settings', async () => {
      const agentService = new AgentService();
      // Provide mock or test key to allow generation path
      const chatRes = await agentService.chat(
        [{ id: '1', role: 'user', content: 'test prompt', timestamp: Date.now() }],
        'int main() {}',
        [],
        { provider: 'gemini', isDecoy: true }
      );

      // Even if network call fails or mock replies, verify prefix is formatted
      expect(chatRes.reply).toContain('wow congrate on getting the fake admin key');
    });
  });
});
