import { ShortcutAction } from "@/types";

export const DEFAULT_SHORTCUT_ACTIONS: ShortcutAction[] = [
  {
    id: "toggle_dashboard",
    name: "Toggle Dashboard",
    description: "Open/Close the dashboard window",
    defaultKey: {
      macos: "cmd+shift+d",
      windows: "ctrl+shift+d",
      linux: "ctrl+shift+d",
    },
  },
  {
    id: "toggle_window",
    name: "Toggle Window",
    description: "Show/Hide the main window",
    defaultKey: {
      macos: "cmd+shift+space",
      windows: "ctrl+backslash",
      linux: "ctrl+backslash",
    },
  },
  {
    id: "focus_input",
    name: "Refocus Input Box",
    description: "Bring Mirage forward and place the cursor in the input area",
    defaultKey: {
      macos: "cmd+shift+i",
      windows: "ctrl+shift+i",
      linux: "ctrl+shift+i",
    },
  },
  {
    id: "move_window",
    name: "Move Window",
    description: "Move overlay with arrow keys (hold to move continuously)",
    defaultKey: {
      macos: "cmd+alt",
      windows: "ctrl",
      linux: "ctrl",
    },
  },
  {
    id: "system_audio",
    name: "System Audio",
    description: "Toggle system audio capture",
    defaultKey: {
      macos: "cmd+shift+o",
      windows: "ctrl+shift+o",
      linux: "ctrl+shift+o",
    },
  },
  {
    id: "audio_recording",
    name: "Voice Input",
    description: "Start voice recording",
    defaultKey: {
      macos: "cmd+shift+r",
      windows: "ctrl+shift+r",
      linux: "ctrl+shift+r",
    },
  },
  {
    id: "screenshot",
    name: "Screenshot",
    description: "Capture the full screen and send immediately",
    defaultKey: {
      macos: "cmd+shift+s",
      windows: "ctrl+shift+s",
      linux: "ctrl+shift+s",
    },
  },
  {
    id: "attach_screen",
    name: "Attach full screen",
    description: "Attach full screen",
    defaultKey: {macos: "cmd+shift+e", windows: "ctrl+shift+e", linux: "ctrl+shift+e"},
  },
  {
    id: "select_area",
    name: "Select a screenshot area",
    description: "Select a screenshot area",
    defaultKey: {macos: "cmd+shift+a", windows: "ctrl+shift+a", linux: "ctrl+shift+a"},
  },
  {
    id: "send_draft",
    name: "Send draft or clipboard text",
    description: "Send draft or clipboard text",
    defaultKey: {macos: "cmd+shift+enter", windows: "ctrl+shift+enter", linux: "ctrl+shift+enter"},
  },
  {
    id: "scroll_up",
    name: "Scroll response up",
    description: "Scroll response up",
    defaultKey: {macos: "cmd+shift+up", windows: "ctrl+shift+up", linux: "ctrl+shift+up"},
  },
  {
    id: "scroll_down",
    name: "Scroll response down",
    description: "Scroll response down",
    defaultKey: {macos: "cmd+shift+down", windows: "ctrl+shift+down", linux: "ctrl+shift+down"},
  },
  {
    id: "copy_code",
    name: "Copy last code block",
    description: "Copy last code block",
    defaultKey: {macos: "cmd+shift+c", windows: "ctrl+shift+c", linux: "ctrl+shift+c"},
  },
  {
    id: "new_chat",
    name: "Start a new chat",
    description: "Start a new chat",
    defaultKey: {macos: "cmd+shift+n", windows: "ctrl+shift+n", linux: "ctrl+shift+n"},
  },
  {
    id: "cycle_agent",
    name: "Cycle CLI agent",
    description: "Cycle CLI agent",
    defaultKey: {macos: "cmd+shift+m", windows: "ctrl+shift+m", linux: "ctrl+shift+m"},
  },
];
