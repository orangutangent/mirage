import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Dropdown } from "./Dropdown";

it("searches long lists and supports keyboard selection, Escape and outside dismissal", () => {
  const change = vi.fn();
  const options = Array.from({ length: 8 }, (_, i) => ({
    label: "Model " + i,
    value: String(i),
  }));
  render(
    <Dropdown label="Model" value="0" options={options} onChange={change} />,
  );
  const trigger = screen.getByRole("button", { name: "Model" });
  fireEvent.click(trigger);
  const search = screen.getByRole("textbox");
  fireEvent.change(search, { target: { value: "Model 6" } });
  expect(screen.getAllByRole("option")).toHaveLength(1);
  fireEvent.keyDown(search, { key: "Enter" });
  expect(change).toHaveBeenCalledWith("6");
  fireEvent.click(trigger);
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "ArrowDown" });
  expect(document.activeElement).toBe(screen.getAllByRole("option")[0]);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("listbox")).toBeNull();
});
