import { TabConfig } from "./types";

/**
 * Lets the editor tell the preview card which tab is being edited.
 *
 * HA renders the editor and the preview as unrelated elements, so there's no direct reference
 * between them. Instead the editor publishes "tab N of these tabs" here and fires a window event;
 * any tabbed-card whose `tabs` serialize identically switches to tab N. The selection is also kept
 * so a preview receiving the matching config later (e.g. after a move or add) can apply it in
 * `setConfig`.
 */

export const EDITOR_SELECT_EVENT = "tabbed-card-editor-select";

let current: { key: string; index: number } | undefined;

const keyOf = (tabs: TabConfig[]) => JSON.stringify(tabs);

export function publishEditorSelection(tabs: TabConfig[], index: number) {
  const key = keyOf(tabs);
  if (current?.key === key && current.index === index) {
    return;
  }
  current = { key, index };
  window.dispatchEvent(new Event(EDITOR_SELECT_EVENT));
}

export function clearEditorSelection() {
  current = undefined;
}

/** The tab the editor has selected for these tabs, if an editor is open on them. */
export function editorSelectionFor(tabs: TabConfig[]): number | undefined {
  if (!current || current.key !== keyOf(tabs)) {
    return undefined;
  }
  return current.index;
}
