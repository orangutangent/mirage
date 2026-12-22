export type Effort = "low" | "medium" | "high";
export function speedSettings() {
  const turbo = localStorage.getItem("mirage.turbo") === "true";
  const saved = localStorage.getItem("mirage.effort");
  const effort: Effort =
    !turbo && (saved === "high" || saved === "medium") ? saved : "low";
  return { turbo, effort };
}
export function recordModelResult(model: string, error?: string) {
  const key = "mirage.codex.rejected." + model;
  if (!error) localStorage.removeItem(key);
  else if (
    /not supported|unsupported model|model.*(unavailable|not found|does not exist|not available|denied)/i.test(
      error,
    )
  ) {
    const actual = error.match(/\b(?:gpt-|o[134]-)[\w.-]+/i)?.[0] ?? model;
    localStorage.setItem(key, actual);
    localStorage.setItem("mirage.codex.rejected." + actual, actual);
  } else return;
  window.dispatchEvent(new Event("mirage-model-result"));
}
