import { beforeEach, describe, expect, it } from "vitest";
import { lastCode, preferences, shouldSend, shotPrompt } from "./overlay";

describe("overlay controls", () => {
  beforeEach(() => localStorage.clear());
  it("uses the last complete code block", () => {
    expect(lastCode("before\n```js\nfirst\n```\n```ts\n  second\n```\nafter")).toBe("  second");
    expect(lastCode("no code")).toBeUndefined();
  });
  it("switches between Enter and Command Enter and preserves Shift Enter", () => {
    const event = {key:"Enter", shiftKey:false, metaKey:false, ctrlKey:false};
    expect(shouldSend(event)).toBe(true);
    localStorage.setItem(preferences.commandEnter, "true");
    expect(shouldSend(event)).toBe(false);
    expect(shouldSend({...event, metaKey:true})).toBe(true);
    expect(shouldSend({...event, metaKey:true, shiftKey:true})).toBe(false);
  });
  it("keeps the quick screenshot instruction independent", () => {
    localStorage.setItem(preferences.prompt, "shot");
    expect(shotPrompt("global")).toBe("global");
    localStorage.setItem(preferences.separate, "true");
    expect(shotPrompt("global")).toBe("shot");
  });
});
