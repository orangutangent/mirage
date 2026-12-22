import { type Effort, recordModelResult } from './preferences';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import {
  type FreelyExecutionResult, type ImportOptions, type PermissionMode, type SessionID,
  type StreamingCallbacks, type TaskID, type ToolType, MessageRole, generateId, toMessageID,
} from './types';
import { getProviderVariable, type LocalStorageSessionsRepository, type LocalStorageTasksService } from './storage-adapter';

export interface CliOptions {
  model?: string;
  effort?: Effort;
  systemPrompt?: string;
  imagesBase64?: string[];
  signal?: AbortSignal;
  requestId?: string;
}

interface StreamEvent {
  type: string;
  textChunk?: string;
  resolvedModel?: string;
  agentSessionId?: string;
  threadId?: string;
  error?: string;
}

export abstract class CliTool {
  abstract readonly toolType: ToolType;
  abstract readonly name: string;
  abstract readonly binary: string;
  abstract readonly command: string;

  constructor(private tasks: LocalStorageTasksService, private sessions: LocalStorageSessionsRepository) {}

  getCapabilities() {
    return {
      supportsSessionImport: false, supportsSessionCreate: false, supportsLiveExecution: true,
      supportsSessionFork: false, supportsChildSpawn: false, supportsGitState: false, supportsStreaming: true,
    };
  }

  async checkInstalled() {
    try {
      return (await invoke<{installed: boolean}>('check_tool_installed', {tool: this.binary})).installed;
    } catch { return false; }
  }

  async executePromptWithStreaming(
    sessionId: SessionID, prompt: string, taskId?: TaskID, permissionMode?: PermissionMode,
    callbacks?: StreamingCallbacks, controller?: AbortController, override?: string, options: CliOptions = {},
  ): Promise<FreelyExecutionResult> {
    const signal = options.signal ?? controller?.signal;
    const result: FreelyExecutionResult = {
      userMessageId: toMessageID(generateId()), assistantMessageIds: [], responseText: '',
      toolType: this.toolType, wasStopped: false,
    };
    await this.sessions.ensureSession(sessionId, this.toolType);
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
      result.responseText = '[' + this.name + ' execution requires Tauri context]';
      return result;
    }
    const message = toMessageID(generateId());
    const requestId = options.requestId ?? sessionId;
    let sdkId: string | undefined;
    let received = 0;
    function consume(event: StreamEvent) {
      if (signal?.aborted || result.wasStopped) return;
      received++;
      if (event.type === 'stopped') result.wasStopped = true;
      if (event.type === 'error') result.error = event.error ?? 'CLI error';
      if (event.type === 'partial' && event.textChunk) {
        result.responseText += event.textChunk;
        void callbacks?.onStreamChunk(message, event.textChunk);
      }
      result.model = event.resolvedModel ?? result.model;
      sdkId ??= event.agentSessionId ?? event.threadId;
    }
    try {
      await callbacks?.onStreamStart(message, {
        session_id: sessionId, task_id: taskId, role: MessageRole.ASSISTANT, timestamp: new Date().toISOString(),
      });
      const session = await this.sessions.findById(sessionId);
      const key = this.binary === 'codex' ? 'OPENAI_API_KEY' : this.binary === 'gemini' ? 'GOOGLE_API_KEY' : undefined;
      const payload = {
        sessionId: requestId, prompt, taskId, permissionMode, effort: options.effort,
        trustTemporaryWorkspace: this.binary === 'gemini' && localStorage.getItem('mirage.workspace.gemini') === 'true',
        model: options.model ?? (this.binary === 'claude' ? override : undefined),
        systemPrompt: options.systemPrompt, imagesBase64: options.imagesBase64 ?? [],
        apiKey: key ? override || getProviderVariable(key) : undefined,
        agentSessionId: session?.sdk_session_id,
      };
      // A minimal IPC bridge may support invoke without an event channel.
      const canListen = this.binary === 'claude' || 'transformCallback' in (window.__TAURI_INTERNALS__ as object);
      const off = canListen ? await listen<StreamEvent>('agent:stream:' + requestId, e => consume(e.payload)) : undefined;
      let events: StreamEvent[];
      try {
        if (signal?.aborted) return result;
        events = await invoke<StreamEvent[]>(this.command, {payload});
      } finally {
        off?.();
      }
      for (const event of events?.slice(received) ?? []) consume(event);
      if (sdkId && !signal?.aborted) await this.sessions.update(sessionId, {sdk_session_id: sdkId});
      if (taskId && result.model) await this.tasks.patch(taskId, {model: result.model});
      if (result.wasStopped) await callbacks?.onStreamError(message, new Error(this.name + ' execution stopped'));
      else await callbacks?.onStreamEnd(message);
      result.assistantMessageIds.push(message);
    } catch (e) {
      result.error = e instanceof Error ? e.message : String(e);
    }
    if (this.binary === 'codex' && !signal?.aborted) recordModelResult(options.model || 'default', result.error);
    return result;
  }

  executePrompt(sessionId: SessionID, prompt: string, taskId?: TaskID, permissionMode?: PermissionMode) {
    return this.executePromptWithStreaming(sessionId, prompt, taskId, permissionMode);
  }

  async importSession(_id: string, _options?: ImportOptions): Promise<void> {
    throw new Error('Session import not yet implemented');
  }

  normalizedSdkResponse(_response: unknown): never {
    throw new Error('normalizedSdkResponse() is deprecated');
  }
}
