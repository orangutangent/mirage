import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useApp } from "@/contexts";
import { AGENT_PROVIDER_IDS, freelyAgentOrchestrator } from "@/lib/agents";
import { getAllSystemPrompts } from "@/lib/database";
import { DEFAULT_SYSTEM_PROMPT, STORAGE_KEYS } from "@/config";
import type { SystemPrompt } from "@/types";

import { Dropdown } from "./Dropdown";
import { Zap, X } from "lucide-react";
import { speedSettings } from "@/lib/agents/preferences";
import {
  LANGUAGES,
  getResponseSettings,
  updateLanguage,
} from "@/lib";

type Auth = { installed: boolean; loggedIn: boolean; detail: string };
type Accounts = Record<string, Auth>;
const statusDot = (a?: Auth) =>
  !a ? ("pending" as const) : a.loggedIn ? ("ok" as const) : ("off" as const);
const statusLabel = (a?: Auth) =>
  !a
    ? "Checking…"
    : a.loggedIn
      ? ["Signed in", a.detail].filter(Boolean).join(" · ")
      : a.detail;

export function CliAlert({
  message,
  dismiss,
  chooseModel,
}: {
  message: string;
  dismiss?: () => void;
  chooseModel?: () => void;
}) {
  const {
    selectedAIProvider: { provider },
  } = useApp();
  const [failure, setFailure] = useState("");
  const cli = freelyAgentOrchestrator.isAgentProvider(provider);
  const trust =
    provider === "gemini-sdk" &&
    /not trusted|workspace trust|trusted directory/i.test(message);
  const login =
    /login|sign.?in|log.?in|not logged|unauthenticated|authentication|oauth required/i.test(
      message,
    );
  return (
    <div
      role="alert"
      className="flex gap-2 items-center rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-xs"
    >
      <span className="min-w-0 flex-1 break-words whitespace-pre-wrap max-h-28 overflow-auto">
        {failure || message}
      </span>
      {cli && (
        <button
          className="shrink-0 rounded-md border px-2 py-1"
          type="button"
          onClick={() => {
            if (trust) {
              localStorage.setItem("mirage.workspace.gemini", "true");
              window.dispatchEvent(new Event("mirage-workspace"));
              setFailure(
                "Gemini can now use Mirage’s dedicated workspace. Retry your request.",
              );
              dismiss?.();
            } else if (login)
              void invoke("open_login", { tool: provider }).catch((e) =>
                setFailure(String(e)),
              );
            else if (chooseModel) chooseModel();
            else
              document
                .querySelector<HTMLButtonElement>(
                  '.cli-row [aria-label="Model"]',
                )
                ?.click();
          }}
        >
          {trust ? "Trust workspace" : login ? "Login" : "Change model"}
        </button>
      )}
      {dismiss && (
        <button type="button" onClick={dismiss} aria-label="Dismiss">
          <X size={14} />
        </button>
      )}
    </div>
  );
}

const names = {
  "claude-code": "Claude",
  codex: "Codex",
  "gemini-sdk": "Gemini",
  "cursor-agent": "Cursor",
};

export function AgentControls({ compact = false }: { compact?: boolean }) {
  const {
    selectedAIProvider,
    onSetSelectedAIProvider,
    systemPrompt,
    setSystemPrompt,
  } = useApp();
  const { provider, variables } = selectedAIProvider;
  const agent = freelyAgentOrchestrator.isAgentProvider(provider)
    ? provider
    : undefined;
  const model = variables.MODEL || variables.model || "default";
  const [models, setModels] = useState<string[]>([]);
  const [error, setError] = useState("");
  const scratchKey = "mirage.workspace.gemini";
  const [trusted, setTrusted] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState("");
  const [prompts, setPrompts] = useState<SystemPrompt[]>([]);
  const [language, setLanguage] = useState(() => getResponseSettings().language);
  const sequence = useRef(0);

  async function load(refresh = false) {
    const id = ++sequence.current;
    setError("");
    if (!agent) return;
    try {
      const list = await invoke<string[]>("list_cli_models", {
        tool: agent,
        refresh,
      });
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
    function syncTrust() {
      setTrusted(localStorage.getItem(scratchKey) === "true");
    }
    window.addEventListener("mirage-workspace", syncTrust);
    function sync(event: StorageEvent) {
      if (event.key === scratchKey) syncTrust();
      if (event.key === "mirage.models") void load();
    }
    window.addEventListener("storage", sync);
    return () => {
      sequence.current++;
      window.removeEventListener("storage", sync);
      window.removeEventListener("mirage-workspace", syncTrust);
    };
  }, [agent]);

  function refreshPrompts() {
    void getAllSystemPrompts()
      .then(setPrompts)
      .catch((e) => setError(String(e)));
  }
  useEffect(refreshPrompts, []);
  const preset = prompts.find((p) => p.prompt === systemPrompt);
  const key =
    agent === "codex"
      ? "OPENAI_API_KEY"
      : agent === "gemini-sdk"
        ? "GOOGLE_API_KEY"
        : "";
  function change(name: string, value: string) {
    setError("");
    onSetSelectedAIProvider({
      provider,
      variables: { ...variables, [name]: value },
    });
    setResult("");
  }

  async function test() {
    if (!agent) return;
    setTesting(true);
    setError("");
    setResult("");
    const id = sequence.current;
    try {
      let text = "";
      const start = performance.now();
      let first = 0;
      for await (const chunk of freelyAgentOrchestrator.execute({
        toolType: agent,
        model,
        apiKey: variables[key],
        userMessage: "Reply with one word: OK",
      })) {
        if (!text && chunk) first = performance.now() - start;
        text += chunk;
      }
      if (id === sequence.current)
        setResult(
          text
            ? `First text in ${Math.round(first)} ms · ${text}`
            : "CLI returned no text",
        );
    } catch (e) {
      if (id === sequence.current) setError(String(e));
    } finally {
      setTesting(false);
    }
  }
  const [accounts, setAccounts] = useState<Accounts>({});
  const [speed, setSpeed] = useState(speedSettings);
  const [rejected, setRejected] = useState("");
  const refreshAccounts = () => {
    void invoke<Accounts>("auth_status")
      .then(setAccounts)
      .catch((e) => setError(String(e)));
  };
  useEffect(() => {
    refreshAccounts();
    let last = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    function refreshSoon() {
      clearTimeout(timer);
      if (Date.now() - last < 15000) return;
      timer = setTimeout(() => {
        last = Date.now();
        refreshAccounts();
      }, 400);
    }
    function syncSpeed() {
      setSpeed(speedSettings());
      setLanguage(getResponseSettings().language);
    }
    window.addEventListener("focus", refreshSoon);
    window.addEventListener("storage", syncSpeed);
    window.addEventListener("mirage-response-settings", syncSpeed);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refreshSoon);
      window.removeEventListener("storage", syncSpeed);
      window.removeEventListener("mirage-response-settings", syncSpeed);
    };
  }, []);
  useEffect(() => {
    function sync() {
      setRejected(
        agent === "codex"
          ? localStorage.getItem("mirage.codex.rejected." + model) || ""
          : "",
      );
    }
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener("mirage-model-result", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("mirage-model-result", sync);
    };
  }, [agent, model]);
  function saveSpeed(effort: string, turbo: boolean) {
    localStorage.setItem("mirage.effort", effort);
    localStorage.setItem("mirage.turbo", String(turbo));
    setSpeed(speedSettings());
  }
  const agents = AGENT_PROVIDER_IDS.map((id) => {
    const auth = accounts[id];
    return {
      value: id,
      label: names[id],
      status: statusDot(auth),
      sub: statusLabel(auth),
      action:
        compact && auth?.installed && !auth.loggedIn
          ? {
              label: "Login",
              run: () =>
                void invoke("open_login", { tool: id }).catch((e) =>
                  setError(String(e)),
                ),
            }
          : undefined,
    };
  });
  const controlRow = (
    <div className={"cli-row" + (compact ? " compact" : "")}>
      <Dropdown
        label="Agent"
        placeholder="Agent"
        value={agent ?? ""}
        options={agents}
        onChange={(provider) =>
          onSetSelectedAIProvider({ provider, variables: {} })
        }
      />
      <Dropdown
        label="Model"
        value={agent ? model : ""}
        placeholder="Model"
        disabled={!agent}
        options={[...new Set(["default", ...models, model])].map((m) => ({
          value: m,
          label: m === "default" ? "CLI default" : m,
          sub:
            agent === "codex" &&
            localStorage.getItem("mirage.codex.rejected." + m)
              ? "Rejected"
              : undefined,
        }))}
        onChange={(value) => change("MODEL", value)}
      />
      <Dropdown
        label="Reasoning effort"
        value={speed.effort}
        disabled={
          !agent ||
          agent === "gemini-sdk" ||
          (agent === "cursor-agent" && ["default", "auto"].includes(model))
        }
        options={["low", "medium", "high"].map((level) => ({
          value: level,
          label:
            "Effort: " + { low: "Low", medium: "Med", high: "High" }[level],
        }))}
        onChange={(level) => saveSpeed(level, speed.turbo && level === "low")}
      />
      <Dropdown
        label="System prompt"
        value={String(preset?.id ?? "")}
        onOpen={refreshPrompts}
        options={[
          {
            value: "",
            label:
              systemPrompt && systemPrompt !== DEFAULT_SYSTEM_PROMPT && !preset
                ? "Custom prompt"
                : "Default prompt",
          },
          ...prompts.map((p) => ({ value: String(p.id), label: p.name })),
        ]}
        onChange={(value) => {
          const selected = prompts.find((p) => String(p.id) === value);
          const prompt = selected?.prompt ?? DEFAULT_SYSTEM_PROMPT;
          setSystemPrompt(prompt);
          localStorage.setItem(STORAGE_KEYS.SYSTEM_PROMPT, prompt);
          if (selected)
            localStorage.setItem(
              STORAGE_KEYS.SELECTED_SYSTEM_PROMPT_ID,
              String(selected.id),
            );
          else localStorage.removeItem(STORAGE_KEYS.SELECTED_SYSTEM_PROMPT_ID);
        }}
      />
      <Dropdown
        label="Response language"
        value={language}
        placeholder="Language"
        options={[
          ...LANGUAGES.filter((l) => l.id === "russian" || l.id === "english"),
          ...LANGUAGES.filter((l) => l.id !== "russian" && l.id !== "english"),
        ].map((l) => ({
          value: l.id,
          label: `${l.flag} ${l.name}`,
        }))}
        onChange={(value) => {
          updateLanguage(value);
          setLanguage(value);
        }}
      />
      <button
        className="cli-turbo"
        type="button"
        disabled={!agent}
        aria-pressed={speed.turbo}
        aria-label="Turbo"
        title="Turbo · Low effort and short answers"
        onClick={() => saveSpeed("low", !speed.turbo)}
      >
        <Zap />
      </button>
    </div>
  );
  const warning =
    error ||
    (rejected &&
      `Codex rejected ${rejected} for this account. Choose another model from the list.`);
  const alert = warning && (
    <div {...(compact ? { "data-panel-alert": "" } : {})}>
      <CliAlert
        message={warning}
        dismiss={() => {
          setError("");
          setRejected("");
        }}
      />
    </div>
  );
  if (compact)
    return (
      <>
        {controlRow}
        {alert}
      </>
    );
  return (
    <section className="cli-settings space-y-3 border-t pt-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Local CLI agents</h3>
        <button
          type="button"
          className="text-xs underline"
          onClick={refreshAccounts}
        >
          Check sign-in
        </button>
      </div>
      <div className="divide-y rounded-lg border px-3">
        {agents.map((a) => (
          <div key={a.value} className="flex items-center gap-2 py-2 text-xs">
            <i className={"cli-dot " + a.status} />
            <span className="w-14 shrink-0 font-medium">{a.label}</span>
            <span className="min-w-0 flex-1 break-words text-muted-foreground">
              {a.sub}
            </span>
            <button
              type="button"
              className="rounded-md border px-3 py-1 disabled:opacity-40"
              disabled={!accounts[a.value]?.installed}
              onClick={() =>
                void invoke("open_login", { tool: a.value }).catch((e) =>
                  setError(String(e)),
                )
              }
            >
              Login
            </button>
          </div>
        ))}
      </div>
      {controlRow}
      {alert}
      {agent && (
        <>
          <p className="text-xs text-muted-foreground">
            Uses your existing CLI login. Manage presets in System prompts.
            Effort applies to Codex, Claude and explicit Cursor models.
          </p>
          {agent === "gemini-sdk" && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={trusted}
                onChange={(e) => {
                  localStorage.setItem(scratchKey, String(e.target.checked));
                  setTrusted(e.target.checked);
                }}
              />{" "}
              Trust Mirage’s dedicated Gemini workspace across requests.
            </label>
          )}
          {key && (
            <input
              className="w-full border rounded-md p-2 text-sm"
              aria-label={key}
              type="password"
              placeholder={key + " (optional, stored locally)"}
              value={variables[key] ?? ""}
              onChange={(e) => change(key, e.target.value)}
            />
          )}
          <div className="flex gap-3 text-sm">
            <button
              type="button"
              className="rounded-md border px-3 py-2"
              onClick={() => {
                refreshAccounts();
                void load(true);
              }}
            >
              Refresh models
            </button>
            <button
              type="button"
              className="rounded-md bg-primary text-primary-foreground px-3 py-2"
              disabled={testing}
              onClick={test}
            >
              {testing ? "Testing…" : "Test CLI"}
            </button>
          </div>
          {result && (
            <output className="block whitespace-pre-wrap break-words text-sm">
              {result}
            </output>
          )}
        </>
      )}
    </section>
  );
}
