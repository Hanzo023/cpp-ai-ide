import { checkPseudocodeSyntax, runPseudocode } from '@shared/pseudocode/index';
import type { CompilerDiagnostic, ExecutionResult, PseudocodeDialectId } from '@shared/types';

export type PseudocodeWorkerRequest =
  | {
      id: string;
      action: 'run';
      code: string;
      dialect?: PseudocodeDialectId;
      stdin?: string;
      maxSteps?: number;
    }
  | {
      id: string;
      action: 'check';
      code: string;
      dialect?: PseudocodeDialectId;
    };

export type PseudocodeWorkerResponse =
  | {
      id: string;
      action: 'run';
      result: ExecutionResult;
    }
  | {
      id: string;
      action: 'check';
      diagnostics: CompilerDiagnostic[];
    };

if (typeof self !== 'undefined') {
  self.onmessage = (event: MessageEvent<PseudocodeWorkerRequest>) => {
  const msg = event.data;

  if (msg.action === 'check') {
    const diagnostics = checkPseudocodeSyntax(msg.code, msg.dialect);
    const response: PseudocodeWorkerResponse = {
      id: msg.id,
      action: 'check',
      diagnostics,
    };
    self.postMessage(response);
    return;
  }

  const result = runPseudocode(msg.code, {
    dialect: msg.dialect,
    stdin: msg.stdin,
    maxSteps: msg.maxSteps,
  });

  const response: PseudocodeWorkerResponse = {
    id: msg.id,
    action: 'run',
    result,
  };
    self.postMessage(response);
  };
}
