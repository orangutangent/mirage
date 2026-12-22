export const preferences = {
  restore: "mirage.restore",
  commandEnter: "mirage.commandEnter",
  separate: "mirage.separate",
  prompt: "mirage.shotPrompt",
};

export function shouldSend(event: {key:string; shiftKey:boolean; metaKey:boolean; ctrlKey:boolean}) {
  const modifier = localStorage.getItem(preferences.commandEnter) === "true";
  return event.key === "Enter" && !event.shiftKey && (!modifier || event.metaKey || event.ctrlKey);
}

export function shotPrompt(global: string) {
  return localStorage.getItem(preferences.separate) === "true"
    ? localStorage.getItem(preferences.prompt)?.trim() || global
    : global;
}

export function lastCode(text: string) {
  const blocks = [...text.matchAll(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm)];
  return blocks[blocks.length - 1]?.[1]?.trimEnd();
}
