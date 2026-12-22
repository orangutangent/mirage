import { afterEach, expect, it, vi } from "vitest";
import { FreelyCursorTool, createStorageAdapter, toSessionID } from "../index";

afterEach(() => {
  delete (window as any).__TAURI_INTERNALS__;
  localStorage.clear();
});

it("resumes Cursor without sharing the session across new chats", async () => {
  const {tasksService, sessionsRepository} = createStorageAdapter();
  const cursor = new FreelyCursorTool(tasksService, sessionsRepository);
  const invoke = vi.fn().mockResolvedValue([
    {type:"partial", textChunk:"Hello", agentSessionId:"cursor-session"},
    {type:"partial", textChunk:" world"},
  ]);
  (window as any).__TAURI_INTERNALS__ = {invoke};
  const first = await cursor.executePrompt(toSessionID("one"), "Hi");
  expect(first.responseText).toBe("Hello world");
  await cursor.executePrompt(toSessionID("one"), "continue");
  await cursor.executePrompt(toSessionID("two"), "reset");
  expect(invoke.mock.calls[1][0]).toBe("run_cursor");
  expect(invoke.mock.calls[1][1].payload.agentSessionId).toBe("cursor-session");
  expect(invoke.mock.calls[2][1].payload.agentSessionId).toBeUndefined();
});
