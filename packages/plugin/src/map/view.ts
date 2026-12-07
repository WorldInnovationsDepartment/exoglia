// The Map tab (spec "Map tab"): a full-page view whose state Obsidian saves with the workspace, so it
// reopens on the view, horizon, node, grouping and filter it was left on. Nothing of the Map runs
// before Obsidian shows the view (spec "Safe start"): the plan store and the controller are made in
// onOpen.

import { ItemView, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { MapController } from "./controller.ts";
import { defaultState, type MapState, parseState } from "./state.ts";

export const MAP_VIEW_TYPE = "exo-map";
/** The exoglia i, registered with addIcon: the ribbon and the tab of the Map. */
export const MAP_ICON = "exoglia";
/**
 * The body of design/logo/obsidian/exoglia-ribbon.svg (100 x 100, currentColor; the dot is told apart
 * by being solid, not amber). A test keeps the two the same; change the file through build_kit.py.
 */
export const MAP_ICON_SVG =
  '<path fill="currentColor" d="M31.25 6.25h37.5v37.5h-37.5ZM31.25 50h6.25v6.25h-6.25ZM31.25 62.5h6.25v6.25h-6.25ZM31.25 75h6.25v6.25h-6.25ZM31.25 87.5h6.25v6.25h-6.25ZM37.5 56.25h6.25v6.25h-6.25ZM37.5 68.75h6.25v6.25h-6.25ZM37.5 81.25h6.25v6.25h-6.25ZM43.75 50h6.25v6.25h-6.25ZM43.75 62.5h6.25v6.25h-6.25ZM43.75 75h6.25v6.25h-6.25ZM43.75 87.5h6.25v6.25h-6.25ZM50 56.25h6.25v6.25h-6.25ZM50 68.75h6.25v6.25h-6.25ZM50 81.25h6.25v6.25h-6.25ZM56.25 50h6.25v6.25h-6.25ZM56.25 62.5h6.25v6.25h-6.25ZM56.25 75h6.25v6.25h-6.25ZM56.25 87.5h6.25v6.25h-6.25ZM62.5 56.25h6.25v6.25h-6.25ZM62.5 68.75h6.25v6.25h-6.25ZM62.5 81.25h6.25v6.25h-6.25Z"/>';

/** What the view needs from the plugin. */
export interface MapViews {
  open(view: MapView, contentEl: HTMLElement, state: MapState): MapController;
  close(view: MapView): void;
}

export class MapView extends ItemView {
  controller: MapController | null = null;
  private pendingState: MapState = defaultState();

  constructor(
    leaf: WorkspaceLeaf,
    private readonly views: MapViews,
  ) {
    super(leaf);
  }

  override getViewType(): string {
    return MAP_VIEW_TYPE;
  }

  override getDisplayText(): string {
    return "Exo-Map";
  }

  override getIcon(): string {
    return MAP_ICON;
  }

  override async onOpen(): Promise<void> {
    this.controller = this.views.open(this, this.contentEl, this.pendingState);
  }

  override async onClose(): Promise<void> {
    this.views.close(this);
    this.controller?.dispose();
    this.controller = null;
  }

  override getState(): Record<string, unknown> {
    // Folds are kept in the plugin's data file for every Map (prefs.ts), not with the tab.
    const { folded: _f, closed: _c, opened: _o, ...s } = this.controller?.state ?? this.pendingState;
    return { ...s, back: [...s.back] };
  }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const s = parseState(state);
    if (this.controller) this.controller.replaceState(s);
    else this.pendingState = s;
    await super.setState(state, result);
  }
}
