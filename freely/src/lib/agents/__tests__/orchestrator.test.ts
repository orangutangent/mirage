import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FreelyAgentOrchestrator,
  AGENT_PROVIDER_IDS,
} from '../orchestrator.js';
import { createStorageAdapter } from '../storage-adapter.js';

vi.mock('@tauri-apps/api/event', () => ({listen: async () => () => {}}));

// Helper to drain an async generator into an array
async function collectAll<T>(gen: AsyncIterable<T>): Promise<T[]> {
  const results: T[] = [];
  for await (const item of gen) results.push(item);
  return results;
}

// ============================================================================
// AGENT_PROVIDER_IDS
// ============================================================================

describe('AGENT_PROVIDER_IDS', () => {
  it('includes claude-code', () => {
    expect(AGENT_PROVIDER_IDS).toContain('claude-code');
  });

  it('includes codex', () => {
    expect(AGENT_PROVIDER_IDS).toContain('codex');
  });

  it('includes gemini-sdk', () => {
    expect(AGENT_PROVIDER_IDS).toContain('gemini-sdk');
  });

  it('has exactly four providers', () => {
    expect(AGENT_PROVIDER_IDS).toHaveLength(4);
  });
});

// ============================================================================
// isAgentProvider
// ============================================================================

describe('FreelyAgentOrchestrator.isAgentProvider', () => {
  let orchestrator: FreelyAgentOrchestrator;

  beforeEach(() => {
    localStorage.clear();
    orchestrator = new FreelyAgentOrchestrator(createStorageAdapter());
  });

  it('returns true for "claude-code"', () => {
    expect(orchestrator.isAgentProvider('claude-code')).toBe(true);
  });

  it('returns true for "codex"', () => {
    expect(orchestrator.isAgentProvider('codex')).toBe(true);
  });

  it('returns true for "gemini-sdk"', () => {
    expect(orchestrator.isAgentProvider('gemini-sdk')).toBe(true);
  });

  it('returns false for unknown providers', () => {
    expect(orchestrator.isAgentProvider('openai')).toBe(false);
    expect(orchestrator.isAgentProvider('gpt-4')).toBe(false);
    expect(orchestrator.isAgentProvider('')).toBe(false);
    expect(orchestrator.isAgentProvider('claude')).toBe(false);
  });
});

// ============================================================================
// execute — routing and non-Tauri paths
// ============================================================================

describe('FreelyAgentOrchestrator.execute', () => {
  let orchestrator: FreelyAgentOrchestrator;

  beforeEach(() => {
    localStorage.clear();
    delete (window as any).__TAURI_INTERNALS__;
    orchestrator = new FreelyAgentOrchestrator(createStorageAdapter());
  });

  afterEach(() => {
    delete (window as any).__TAURI_INTERNALS__;
  });

  describe('claude-code', () => {
    it('yields nothing and completes cleanly in non-Tauri context', async () => {
      const chunks = await collectAll(
        orchestrator.execute({ toolType: 'claude-code', userMessage: 'Hello!' })
      );
      expect(chunks).toEqual([]);
    });

    it('respects an already-aborted signal', async () => {
      const controller = new AbortController();
      controller.abort();
      const chunks = await collectAll(
        orchestrator.execute({
          toolType: 'claude-code',
          userMessage: 'Hello!',
          signal: controller.signal,
        })
      );
      expect(chunks).toEqual([]);
    });

    it('streams chunks when Tauri context is available', async () => {
      const mockInvoke = vi.fn().mockResolvedValue([
        { type: 'partial', textChunk: 'Hello' },
        { type: 'partial', textChunk: ' world' },
        { type: 'complete' },
      ]);
      let callbackId = 0;
      (window as any).__TAURI_INTERNALS__ = {
        invoke: mockInvoke,
        transformCallback: () => callbackId++,
      };

      const chunks = await collectAll(
        orchestrator.execute({ toolType: 'claude-code', userMessage: 'Test prompt' })
      );
      expect(chunks).toEqual(['Hello', ' world']);
    });

    it('propagates tool errors as thrown errors from the generator', async () => {
      // Tool catches invoke errors and returns result.error — orchestrator wraps it
      const mockInvoke = vi.fn().mockRejectedValue(new Error('Tauri error'));
      let callbackId = 0;
      (window as any).__TAURI_INTERNALS__ = {
        invoke: mockInvoke,
        transformCallback: () => callbackId++,
      };

      await expect(
        collectAll(orchestrator.execute({ toolType: 'claude-code', userMessage: 'Test' }))
      ).rejects.toThrow('Tauri error');
    });
  });

  describe('codex', () => {
    it('uses OAuth by default', async () => {
      await expect(
        collectAll(orchestrator.execute({ toolType: 'codex', userMessage: 'Hello!' }))
      ).resolves.toEqual([]);
    });

    it('yields nothing for codex with API key in non-Tauri context', async () => {
      localStorage.setItem('freely_provider_var_OPENAI_API_KEY', 'sk-test');
      const chunks = await collectAll(
        orchestrator.execute({ toolType: 'codex', userMessage: 'Hello!' })
      );
      expect(chunks).toEqual([]);
    });

    it('passes the orchestrator-level API key check when apiKey param is provided', async () => {
      // The orchestrator's own check uses params.apiKey, so it does NOT throw
      // immediately. The apiKey is now forwarded as apiKeyOverride to the tool,
      // so the tool also succeeds. In non-Tauri context the tool returns a
      // placeholder result and the generator yields nothing.
      const chunks = await collectAll(
        orchestrator.execute({
          toolType: 'codex',
          userMessage: 'Hello!',
          apiKey: 'sk-direct',
        })
      );
      expect(chunks).toEqual([]);
    });
  });

  describe('gemini-sdk', () => {
    it('yields nothing and completes cleanly in non-Tauri context', async () => {
      const chunks = await collectAll(
        orchestrator.execute({ toolType: 'gemini-sdk', userMessage: 'Hello!' })
      );
      expect(chunks).toEqual([]);
    });

    it('streams chunks when Tauri context is available', async () => {
      const mockInvoke = vi.fn().mockResolvedValue([
        { type: 'partial', textChunk: 'Gemini ' },
        { type: 'partial', textChunk: 'response' },
        { type: 'complete' },
      ]);
      let callbackId = 0;
      (window as any).__TAURI_INTERNALS__ = {
        invoke: mockInvoke,
        transformCallback: () => callbackId++,
      };

      const chunks = await collectAll(
        orchestrator.execute({ toolType: 'gemini-sdk', userMessage: 'Hello!' })
      );
      expect(chunks).toEqual(['Gemini ', 'response']);
    });
  });
});

// ============================================================================
// getAvailableTools
// ============================================================================

describe('FreelyAgentOrchestrator.getAvailableTools', () => {
  beforeEach(() => {
    localStorage.clear();
    delete (window as any).__TAURI_INTERNALS__;
  });

  afterEach(() => {
    delete (window as any).__TAURI_INTERNALS__;
  });

  it('returns false for all tools in non-Tauri context', async () => {
    const orchestrator = new FreelyAgentOrchestrator(createStorageAdapter());
    const tools = await orchestrator.getAvailableTools();
    expect(tools['claude-code']).toBe(false);
    expect(tools['codex']).toBe(false);
    expect(tools['gemini-sdk']).toBe(false);
  });

  it('returns true for tools reported installed by Tauri', async () => {
    const mockInvoke = vi
      .fn()
      .mockResolvedValue({ installed: true });
    let callbackId = 0;
    (window as any).__TAURI_INTERNALS__ = {
      invoke: mockInvoke,
      transformCallback: () => callbackId++,
    };

    const orchestrator = new FreelyAgentOrchestrator(createStorageAdapter());
    const tools = await orchestrator.getAvailableTools();
    expect(tools['claude-code']).toBe(true);
    expect(tools['codex']).toBe(true);
    expect(tools['gemini-sdk']).toBe(true);
  });
});

describe('CLI attachments and resume', () => {
  afterEach(() => {
    delete (window as any).__TAURI_INTERNALS__;
    localStorage.clear();
  });
  it.each(['claude-code', 'codex', 'gemini-sdk', 'cursor-agent'] as const)('forwards two images and model to %s without keys', async toolType => {
    const invoke = vi.fn().mockResolvedValue([{type:'partial', textChunk:'ok'}]);
    (window as any).__TAURI_INTERNALS__ = {invoke};
    const orchestrator = new FreelyAgentOrchestrator();
    const imagesBase64 = ['a', 'b'];
    expect(await collectAll(orchestrator.execute({toolType, imagesBase64, model:'custom', systemPrompt:'Be brief', userMessage:'check'}))).toEqual(['ok']);
    const payload = invoke.mock.calls[0][1].payload;
    expect(payload).toMatchObject({imagesBase64, model:'custom', systemPrompt:'Be brief'});
    expect(payload.apiKey).toBeFalsy();
  });

  it('FreelyCursorTool resumes the same chat and surfaces CLI failures', async () => {
    const invoke = vi.fn().mockResolvedValueOnce([{type:'partial',agentSessionId:'chat-id',textChunk:'Hi'}])
      .mockRejectedValueOnce('Run cursor-agent login');
    (window as any).__TAURI_INTERNALS__ = {invoke};
    const orchestrator = new FreelyAgentOrchestrator();
    const request = {toolType:'cursor-agent' as const,sessionId:'chat',userMessage:'Hello'};
    await collectAll(orchestrator.execute(request));
    await expect(collectAll(orchestrator.execute(request))).rejects.toThrow('Run cursor-agent login');
    expect(invoke.mock.calls[1].slice(0, 2)).toEqual(['run_cursor', {payload:expect.objectContaining({agentSessionId:'chat-id'})}]);
  });
});

describe('CLI continuity and speed', () => {
  afterEach(() => {
    localStorage.clear();
    delete (window as any).__TAURI_INTERNALS__;
  });

  it.each(AGENT_PROVIDER_IDS)('resumes %s without injecting history', async toolType => {
    const invoke = vi.fn().mockResolvedValue([
      {type:'partial',agentSessionId:'real-session'},
      {type:'partial',textChunk:'OK'},
    ]);
    (window as any).__TAURI_INTERNALS__ = {invoke};
    const orchestrator = new FreelyAgentOrchestrator();
    const settings = {toolType, sessionId:'chat-one', model:'explicit-model'};
    await collectAll(orchestrator.execute({...settings,userMessage:'first'}));
    localStorage.setItem('mirage.turbo','true');
    localStorage.setItem('mirage.effort','high');
    await collectAll(orchestrator.execute({...settings,userMessage:'second',history:[{role:'user',content:'first'}]}));
    const first = invoke.mock.calls[0][1].payload;
    const second = invoke.mock.calls[1][1].payload;
    expect(first.agentSessionId).toBeUndefined();
    expect(second).toMatchObject({model:'explicit-model',prompt:'second',agentSessionId:'real-session',effort:'low'});
    expect(second.systemPrompt).toContain('without preamble');
    expect(second.sessionId).not.toEqual(first.sessionId);
    await collectAll(orchestrator.execute({...settings,sessionId:'chat-two',userMessage:'next'}));
    expect(invoke.mock.calls[2][1].payload.agentSessionId).toBeUndefined();
  });
});

it("marks a rejected Codex default and preserves a user-selected effort",async()=>{
  localStorage.clear();
  localStorage.setItem("mirage.effort","high");
  const invoke = vi.fn().mockRejectedValue(new Error("The 'gpt-6.3-astra' model is not supported with ChatGPT."));
  (window as any).__TAURI_INTERNALS__ = {invoke};
  try {
    await expect(collectAll(new FreelyAgentOrchestrator().execute({toolType:'codex',userMessage:'test',model:'default'}))).rejects.toThrow("not supported");
    expect(invoke.mock.calls[0][1].payload.effort).toEqual("high");
    expect(localStorage.getItem("mirage.codex.rejected.default")).toBe("gpt-6.3-astra");
    expect(localStorage.getItem("mirage.codex.rejected.gpt-6.3-astra")).toBeTruthy();
  } finally {
    localStorage.clear();
    delete (window as any).__TAURI_INTERNALS__;
  }
});
