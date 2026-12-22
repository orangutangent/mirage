import { useState } from "react";
import { preferences } from "@/lib/overlay";

export function OverlaySettings() {
  const [values, setValues] = useState(() => ({
    restore: localStorage.getItem(preferences.restore) !== "false",
    commandEnter: localStorage.getItem(preferences.commandEnter) === "true",
    separate: localStorage.getItem(preferences.separate) === "true",
  }));
  const [prompt, setPrompt] = useState(localStorage.getItem(preferences.prompt) || "");
  const labels = {
    restore: "Return keyboard focus after sending",
    commandEnter: "Require ⌘ Enter to send (Shift Enter inserts a line break)",
    separate: "Use a separate system prompt for quick screenshots",
  };
  return <section className="space-y-3 text-sm">
    <h3 className="text-base font-semibold">Overlay</h3>
    {(Object.keys(labels) as Array<keyof typeof labels>).map(key => (
      <label key={key} className="flex items-center gap-2">
        <input type="checkbox" checked={values[key]} onChange={e => {
          localStorage.setItem(preferences[key], String(e.target.checked));
          setValues({...values, [key]:e.target.checked});
        }} />{labels[key]}
      </label>
    ))}
    {values.separate && <textarea className="rounded-md border p-3 w-full" rows={4}
      placeholder="Leave blank to use the global system prompt" value={prompt}
      onChange={e => {setPrompt(e.target.value); localStorage.setItem(preferences.prompt, e.target.value);}} />}
    <p className="text-xs text-muted-foreground">⌘ ⇧ Return sends your draft, or clipboard text if the draft is empty. Remap or disable it under Cursor &amp; Shortcuts.</p>
  </section>;
}
