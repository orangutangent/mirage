import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import "./Dropdown.css";

export type DropdownOpt = {
  value: string;
  label: string;
  sub?: string;
  status?: "ok" | "off" | "pending";
  hint?: string;
  disabled?: boolean;
  action?: { label: string; run: () => void };
};
export function Dropdown({
  value,
  options,
  onChange,
  placeholder = "Select…",
  searchable = options.length > 6,
  label,
  disabled,
  onOpen,
  searchPlaceholder = "Search…",
}: {
  value: string;
  options: DropdownOpt[];
  label: string;
  disabled?: boolean;
  onOpen?: () => void;
  onChange: (v: string) => void;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
}) {
  const [open, setOpen] = useState(false),
    trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  const [query, filter] = useState("");
  const term = query.trim().toLowerCase();
  const shown =
    searchable && term
      ? options.filter((o) =>
          [o.label, o.value, o.hint, o.sub].some((s) =>
            s?.toLowerCase().includes(term),
          ),
        )
      : options;
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (!open) {
      filter("");
      return;
    }
    const overlay = !!document.querySelector(".cli-row.compact");
    if (overlay) void invoke("overlay_focus", { editing: true, hide: false });
    const btn = trigger.current!,
      box = menu.current!;
    const place = () => {
      const r = btn.getBoundingClientRect(),
        below = innerHeight - r.bottom - 14,
        above = r.top - 14;
      const up = below < Math.min(box.scrollHeight, 265) && above > below;
      Object.assign(box.style, {
        width: Math.min(innerWidth - 16, Math.max(306, r.width)) + "px",
        left:
          Math.max(
            8,
            Math.min(
              innerWidth -
                Math.min(innerWidth - 16, Math.max(306, r.width)) -
                8,
              r.left,
            ),
          ) + "px",
        maxHeight: Math.min(265, up ? above : below) + "px",
        top: up ? "auto" : r.bottom + 5 + "px",
        bottom: up ? innerHeight - r.top + 5 + "px" : "auto",
      });
    };
    place();
    const current =
      box.querySelector<HTMLButtonElement>(".selected:enabled") ??
      box.querySelector<HTMLButtonElement>("button:enabled");
    (box.querySelector("input") ?? current)?.focus({ preventScroll: true });
    if (current)
      box.scrollTop = Math.max(0, current.offsetTop - box.clientHeight / 2);
    const outside = (e: Event) => {
      if (!box.contains(e.target as Node) && !btn.contains(e.target as Node))
        setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Tab") {
        e.stopPropagation();
        if (e.key === "Escape") e.preventDefault();
        close();
        return;
      }
      const items = Array.from(
        box.querySelectorAll<HTMLButtonElement>("button:enabled"),
      );
      if (!items.length) return;
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.isComposing) return;
      if (e.target instanceof HTMLInputElement) {
        if (e.key === "Enter") {
          e.preventDefault();
          items[0].click();
          return;
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      }
      const index = (
        {
          ArrowDown: i + 1,
          ArrowUp: i < 0 ? items.length - 1 : i - 1,
          Home: 0,
          End: items.length - 1,
        } as Record<string, number>
      )[e.key];
      if (index !== undefined) {
        e.preventDefault();
        items[(index + items.length) % items.length].focus();
      }
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      if (overlay && !(document.activeElement instanceof HTMLTextAreaElement))
        void invoke("overlay_focus", { editing: false, hide: false });
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);
  const selected = options.find((o) => o.value === value);
  const title = selected?.label ?? (value || placeholder);
  return (
    <div className={"dropdown" + (open ? " open" : "")}>
      <button
        aria-label={label}
        title={
          label + " · " + title + (selected?.sub ? " · " + selected.sub : "")
        }
        disabled={disabled}
        ref={trigger}
        type="button"
        className="dropdownBtn"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
        onKeyDown={(e) => {
          if (["ArrowUp", "ArrowDown"].includes(e.key)) {
            e.preventDefault();
            if (!open) onOpen?.();
            setOpen(true);
          }
        }}
      >
        {selected?.status && <i className={"cli-dot " + selected.status} />}
        <span className="truncate">{title}</span>
        <ChevronDown />
      </button>
      {open &&
        createPortal(
          <div
            role="listbox"
            data-mirage-dropdown=""
            aria-label={label}
            ref={menu}
            className="dropdownMenu"
            onClick={(e) => e.stopPropagation()}
          >
            {searchable && (
              <div className="dropdownSearch">
                <input
                  aria-label={searchPlaceholder}
                  placeholder={searchPlaceholder}
                  value={query}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => {
                    filter(e.target.value);
                    if (menu.current) menu.current.scrollTop = 0;
                  }}
                />
              </div>
            )}
            {!shown.length && (
              <div className="emptyMenu" role="status">
                No matches
              </div>
            )}
            {shown.map((o) => (
              <div key={o.value} className="dropdownLine">
                <button
                  type="button"
                  role="option"
                  aria-selected={value === o.value}
                  title={o.label}
                  disabled={o.disabled}
                  className={
                    "dropdownItem" + (o.value === value ? " selected" : "")
                  }
                  onClick={() => {
                    onChange(o.value);
                    close();
                  }}
                >
                  {o.status && <i className={"cli-dot " + o.status} />}
                  <span className="truncate">{o.label}</span>
                  {(o.sub || o.hint) && (
                    <small className="truncate" title={o.sub || o.hint}>
                      {o.sub || o.hint}
                    </small>
                  )}
                  {o.value === value && <Check />}
                </button>
                {o.action && (
                  <button
                    className="dropdownAction"
                    type="button"
                    aria-label={o.action.label + " " + o.label}
                    onClick={() => {
                      o.action?.run();
                      close();
                    }}
                  >
                    {o.action.label}
                  </button>
                )}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
