import { invoke } from '@tauri-apps/api/core';
import { FreelyCursorTool } from './cursor/freely-cursor-tool';
import { FreelyClaudeTool } from './claude/freely-claude-tool.js';
import { FreelyCodexTool } from './codex/freely-codex-tool.js';
import { FreelyGeminiTool } from './gemini/freely-gemini-tool.js';
import {
  createStorageAdapter,
  type FreelyStorageAdapter,
} from './storage-adapter.js';
import {
  type SessionID,
  type StreamingCallbacks,
  type MessageID,
  generateId,
  toSessionID,
} from './types.js';

export const AGENT_PROVIDER_IDS = ['claude-code', 'codex', 'gemini-sdk', 'cursor-agent'] as const;
export type AgentProviderId = (typeof AGENT_PROVIDER_IDS)[number];

export interface AgentExecuteParams {
  toolType: AgentProviderId;
  userMessage: string;
  systemPrompt?: string;
  history?: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  /**
   * Optional session ID for conversation continuity.
   * If omitted a new session ID is generated per call (stateless).
   */
  sessionId?: string;
  /** API key for Codex (OPENAI_API_KEY) or Gemini (GOOGLE_API_KEY) — falls back to localStorage */
  apiKey?: string;
  /** Model override (e.g. "claude-sonnet-4-5-20250514", "haiku") — passed as --model to CLI */
  model?: string;
  imagesBase64?: string[];
  signal?: AbortSignal;
}

export class FreelyAgentOrchestrator {
  private readonly storage: FreelyStorageAdapter;
  private readonly claudeTool: FreelyClaudeTool;
  private readonly codexTool: FreelyCodexTool;
  private readonly cursorTool: FreelyCursorTool;
  private readonly geminiTool: FreelyGeminiTool;

  constructor(storage?: FreelyStorageAdapter) {
    this.storage = storage ?? createStorageAdapter();

    this.claudeTool = new FreelyClaudeTool(
      this.storage.tasksService,
      this.storage.sessionsService,
      this.storage.sessionsRepository
    );

    this.codexTool = new FreelyCodexTool(
      this.storage.tasksService,
      this.storage.sessionsRepository
    );

    this.cursorTool = new FreelyCursorTool(this.storage.tasksService, this.storage.sessionsRepository);
    this.geminiTool = new FreelyGeminiTool(
      this.storage.tasksService,
      this.storage.sessionsRepository
    );
  }

  /** Returns true if the given provider ID is handled by this orchestrator */
  isAgentProvider(id: string): id is AgentProviderId {
    return (AGENT_PROVIDER_IDS as readonly string[]).includes(id);
  }

  private buildPromptWithHistory(params: AgentExecuteParams): string {
    if (!params.history?.length) return params.userMessage;

    const MAX_HISTORY_MESSAGES = 20;

    const historyBlock = params.history
      .slice(-MAX_HISTORY_MESSAGES)
      .map((m) => {
        // Escape closing tags to prevent content from breaking the XML-like structure
        const sanitized = m.content.replace(/<\//g, '&lt;/');
        return `[${m.role}]: ${sanitized}`;
      })
      .join('\n\n');

    return `<conversation_history>\n${historyBlock}\n</conversation_history>\n\n${params.userMessage}`;
  }


  async *execute(params: AgentExecuteParams): AsyncIterable<string> {
    const {toolType, signal, model, systemPrompt, imagesBase64} = params;
    if (signal?.aborted) return;
    const tool = {
      'claude-code': this.claudeTool, codex: this.codexTool,
      'gemini-sdk': this.geminiTool, 'cursor-agent': this.cursorTool,
    }[toolType];
    if (!tool) throw new Error('Unknown CLI provider');
    const sessionId = toSessionID(toolType + '-' + (params.sessionId ?? generateId()));
    const requestId = generateId();
    const prompt = tool === this.claudeTool || tool === this.cursorTool
      ? params.userMessage : this.buildPromptWithHistory(params);
    const queue: string[] = [];
    const waiters: Array<() => void> = [];
    let done = false;
    let error: Error | null = null;
    const finish = (err?: Error) => {
      done = true;
      error = err ?? null;
      waiters.shift()?.();
    };
    const stop = () => {
      void invoke('kill_agent_process', {sessionId: requestId}).catch(() => {});
      finish();
    };
    signal?.addEventListener('abort', stop, {once:true});
    const callbacks = buildStreamingCallbacks(chunk => {
      queue.push(chunk);
      waiters.shift()?.();
    }, finish);
    const key = tool === this.codexTool || tool === this.geminiTool ? params.apiKey : undefined;
    try {
      void tool.executePromptWithStreaming(sessionId, prompt, undefined, undefined, callbacks, undefined,
        key, {requestId, signal, systemPrompt, model, imagesBase64})
        .then(result => finish(result.error ? new Error(result.error) : undefined))
        .catch(e => finish(e instanceof Error ? e : new Error(String(e))));
      yield* drainQueue(queue, waiters, () => done, () => error, signal);
    } finally {
      signal?.removeEventListener('abort', stop);
      if (!done) stop();
    }
  }

  /**
   * Check which agent tools are installed on the current system.
   */
  async getAvailableTools(): Promise<Record<AgentProviderId, boolean>> {
    const [claude, codex, gemini, cursor] = await Promise.all([
      this.claudeTool.checkInstalled(),
      this.codexTool.checkInstalled(),
      this.geminiTool.checkInstalled(),
      this.cursorTool.checkInstalled(),
    ]);

    return {
      'claude-code': claude,
      codex,
      'gemini-sdk': gemini,
      'cursor-agent': cursor,
    };
  }
}

// ============================================================================
// Helpers: streaming callbacks → async generator bridge
// ============================================================================

/** Build StreamingCallbacks that funnel chunks into the provided enqueue/finish functions */
function buildStreamingCallbacks(
  enqueue: (chunk: string) => void,
  finish: (err?: Error) => void,
  signal?: AbortSignal
): StreamingCallbacks {
  // Abort support
  signal?.addEventListener('abort', () => finish(new Error('Aborted')), { once: true });

  return {
    async onStreamStart(_messageId: MessageID, _metadata: { session_id: SessionID; task_id?: unknown; role: string; timestamp: string }) {
      // noop
    },
    async onStreamChunk(_messageId: MessageID, chunk: string) {
      enqueue(chunk);
    },
    async onStreamEnd(_messageId: MessageID) {
      // noop — finish() called by executePromptWithStreaming's .then()
    },
    async onStreamError(_messageId: MessageID, error: Error) {
      finish(error);
    },
  };
}

/** Maximum time to wait for the next chunk before assuming the CLI process has crashed. */
const DRAIN_TIMEOUT_MS = 185_000;

/** Async generator that yields from a push queue until done */
async function* drainQueue(
  queue: string[],
  waiters: Array<() => void>,
  isDone: () => boolean,
  getError: () => Error | null,
  signal?: AbortSignal
): AsyncGenerator<string> {
  while (true) {
    if (signal?.aborted) return;

    if (queue.length > 0) {
      yield queue.shift()!;
      continue;
    }

    if (isDone()) {
      // Drain any remaining items
      while (queue.length > 0) yield queue.shift()!;
      const err = getError();
      if (err) throw err;
      return;
    }

    // Wait for next chunk or done signal, with a timeout to prevent hanging
    // indefinitely if the CLI process crashes without calling finish().
    const timedOut = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(true), DRAIN_TIMEOUT_MS);
      waiters.push(() => {
        clearTimeout(timer);
        resolve(false);
      });
    });

    if (timedOut) {
      throw new Error(
        `Agent stream timed out after ${DRAIN_TIMEOUT_MS / 1000}s — CLI process may have crashed.`
      );
    }
  }
}

/** Singleton instance used across the app */
export const freelyAgentOrchestrator = new FreelyAgentOrchestrator();
