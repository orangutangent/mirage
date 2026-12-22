import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useApp } from "@/contexts";
import { AGENT_PROVIDER_IDS, freelyAgentOrchestrator } from "@/lib/agents";
import { getAllSystemPrompts } from "@/lib/database";
import { DEFAULT_SYSTEM_PROMPT, STORAGE_KEYS } from "@/config";
import type { SystemPrompt } from "@/types";

const names = { "claude-code": "Claude", codex: "Codex", "gemini-sdk": "Gemini", "cursor-agent": "Cursor" };

export function AgentControls({ compact = false }: { compact?: boolean }) {
  const { selectedAIProvider, onSetSelectedAIProvider, systemPrompt, setSystemPrompt } = useApp();
  const { provider, variables } = selectedAIProvider;
  const agent = freelyAgentOrchestrator.isAgentProvider(provider) ? provider : undefined;
  const model = variables.MODEL || variables.model || "default";
  const [models, setModels] = useState<string[]>([]);
  const [error, setError] = useState("");
  const scratchKey = "mirage.scratch." + (agent === "gemini-sdk" ? "gemini" : agent);
  const [trusted, setTrusted] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState("");
  const [prompts, setPrompts] = useState<SystemPrompt[]>([]);
  const sequence = useRef(0);

  async function load(refresh = false) {
    const id = ++sequence.current;
    setError("");
    if (!agent) return;
    try {
      const list = await invoke<string[]>("list_cli_models", { tool: agent, refresh });
      if (sequence.current === id) {
        setModels(list);
        if (refresh) localStorage.setItem("mirage.models", String(Date.now()));
      }
    } catch (e) {
      if (sequence.current === id) setError(String(e));
    }
  }

  useEffect(() => {
    setTrusted(localStorage.getItem(scratchKey) === "true");
    setModels([]);
    setResult("");
    void load();
    function sync(event: StorageEvent) {
      if (event.key === "mirage.models") void load();
    }
    window.addEventListener("storage", sync);
    return () => { sequence.current++; window.removeEventListener("storage", sync); };
  }, [agent]);

  function refreshPrompts() {
    void getAllSystemPrompts().then(setPrompts).catch(e => setError(String(e)));
  }
  useEffect(refreshPrompts, []);
  const preset = prompts.find(p => p.prompt === systemPrompt);
  const key = agent === "codex" ? "OPENAI_API_KEY" : agent === "gemini-sdk" ? "GOOGLE_API_KEY" : "";
  function change(name: string, value: string) {
    onSetSelectedAIProvider({provider, variables: {...variables, [name]: value}});
    setResult("");
  }

  async function test() {
    if (!agent) return;
    setTesting(true);
    setResult("");
    const id = sequence.current;
    try {
      let text = "";
      for await (const chunk of freelyAgentOrchestrator.execute({
        toolType: agent, model, apiKey: variables[key], userMessage: "Reply with one word: OK",
      })) text += chunk;
      if (id === sequence.current) setResult(text || "CLI returned no text");
    } catch (e) {
      if (id === sequence.current) setResult(String(e));
    } finally { setTesting(false); }
  }
  const style = compact ? "text-[10px] w-[66px] min-w-0 bg-transparent truncate" : "rounded-md border bg-background p-2 text-sm";
  return (
    <div className={compact ? "flex gap-1 items-center" : "space-y-3 border-t pt-4"}>
      {!compact && <h3 className="font-semibold">Local CLI agents</h3>}
      <select aria-label="Agent" className={style} value={agent ?? ""} onChange={e => onSetSelectedAIProvider({provider:e.target.value, variables:{}})}>
        <option value="" disabled>Agent</option>
        {AGENT_PROVIDER_IDS.map(id => <option key={id} value={id}>{names[id]}</option>)}
      </select>
      {agent && <select aria-label="Model" className={style} title={error || model} value={model}
        onChange={e => change("MODEL", e.target.value)}>
        {[...new Set(["default", ...models, model])].map(m => <option key={m}>{m}</option>)}
      </select>}
      <select aria-label="System prompt" className={style} title={preset?.name ?? "System prompt"} value={preset?.id ?? ""}
        onPointerDown={refreshPrompts} onChange={e => {
          const selected = prompts.find(p => String(p.id) === e.target.value);
          const prompt = selected?.prompt ?? DEFAULT_SYSTEM_PROMPT;
          setSystemPrompt(prompt);
          localStorage.setItem(STORAGE_KEYS.SYSTEM_PROMPT, prompt);
          if (selected) localStorage.setItem(STORAGE_KEYS.SELECTED_SYSTEM_PROMPT_ID, String(selected.id));
          else localStorage.removeItem(STORAGE_KEYS.SELECTED_SYSTEM_PROMPT_ID);
        }}>
        <option value="">Default</option>
        {prompts.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {compact && error && <span className="text-destructive" title={error}>!</span>}
      {!compact && agent && <>
        <p className="text-xs text-muted-foreground">Uses your existing CLI login. Manage editable presets in System prompts.</p>
        {(agent === "gemini-sdk" || agent === "cursor-agent") && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={trusted} onChange={e => {
              localStorage.setItem(scratchKey, String(e.target.checked));
              setTrusted(e.target.checked);
            }} />
            <span>Trust a temporary workspace for {names[agent]}.
              <small className="block text-muted-foreground">Mirage creates a fresh folder for each request with only your attachments and removes it afterwards.</small>
            </span>
          </label>
        )}
        {key && <input className="w-full border rounded-md p-2 text-sm" aria-label={key} type="password"
          placeholder={key + " (optional, stored locally)"} value={variables[key] ?? ""} onChange={e => change(key,e.target.value)} />}
        <div className="flex gap-3 text-sm">
          <button type="button" className="rounded-md border px-3 py-2" onClick={() => load(true)}>Refresh models</button>
          <button type="button" className="rounded-md bg-primary text-primary-foreground px-3 py-2" disabled={testing} onClick={test}>{testing ? "Testing…" : "Test CLI"}</button>
        </div>
        {error && <p role="alert" className="whitespace-pre-wrap break-words text-destructive text-sm">{error}</p>}
        {result && <output className="block whitespace-pre-wrap break-words text-sm">{result}</output>}
      </>}
    </div>
  );
}
