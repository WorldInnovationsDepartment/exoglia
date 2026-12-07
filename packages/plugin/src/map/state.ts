// The Map's view state: what Obsidian saves with the workspace, so the Map reopens on the view, horizon,
// node, grouping and filter it was left on, and its skeleton can draw the last layout (spec "Map tab",
// "Four states for every region").

import { DELEGATED_BY, type DelegatedBy } from "@exoglia/core";

export const VIEWS = ["strategic", "operational", "delegated", "inbox"] as const;
export type ViewName = (typeof VIEWS)[number];
export const HORIZONS = ["year", "quarter", "month"] as const;
export type Horizon = (typeof HORIZONS)[number];
/** How the Inbox view lists the inbox tasks (change add-map-inbox-view). */
export const INBOX_BY = ["circle", "project", "age"] as const;
export type InboxBy = (typeof INBOX_BY)[number];

/**
 * A plan element, as a stable reference: `circle:<name>`, `goal:<id>`, `strategy:<goal id>|<text>`,
 * `commitment:<period>|<text>`, `project:<path>`, `task:<handle>|<path>|<text>`.
 */
export type NodeRef = string;

/** One placed node of the last mind map drawn: its id and box, for the loading skeleton. */
export type LayoutBox = { id: string; x: number; y: number; w: number; lines: number };
export type CachedLayout = { horizon: Horizon; width: number; height: number; boxes: LayoutBox[] };

export type Place = { view: ViewName; node: NodeRef | null };

export type MapState = {
  view: ViewName;
  /** The element whose node page is open, or null for the view itself. */
  node: NodeRef | null;
  horizon: Horizon;
  by: DelegatedBy;
  /** The Inbox view's grouping; separate from `by`, so one view never changes the other. */
  inboxBy: InboxBy;
  attention: boolean;
  filter: string;
  /** Mind-map nodes whose branches are folded. */
  folded: string[];
  /** The node the map lights and opens on: the last element visited. */
  selected: NodeRef | null;
  /** Where "back" goes, most recent last. */
  back: Place[];
  layout: CachedLayout | null;
  /** Groups the user closed (they start open), and folded rows and groups the user opened (they start closed). */
  closed: string[];
  opened: string[];
  /** The blind spots' disclosure on a narrow leaf. */
  blindOpen: boolean;
};

export const MAX_BACK = 50;

export function defaultState(): MapState {
  return { view: "strategic", node: null, horizon: "year", by: "person", inboxBy: "circle", attention: false, filter: "", folded: [], selected: null, back: [], layout: null, closed: [], opened: [], blindOpen: false };
}

const strings = (v: unknown, max = 500): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-max) : []);

const oneOf = <T extends string>(list: readonly T[], v: unknown, d: T): T => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : d);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

function layoutOf(v: unknown): CachedLayout | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.boxes) || typeof o.width !== "number" || typeof o.height !== "number") return null;
  const boxes = o.boxes.filter(
    (b): b is LayoutBox => typeof b === "object" && b !== null && typeof (b as LayoutBox).id === "string" && ["x", "y", "w", "lines"].every((k) => typeof (b as Record<string, unknown>)[k] === "number"),
  );
  return { horizon: oneOf(HORIZONS, o.horizon, "year"), width: o.width, height: o.height, boxes };
}

/** The state Obsidian handed back, with anything unknown or malformed replaced by the default. */
export function parseState(raw: unknown): MapState {
  const d = defaultState();
  if (typeof raw !== "object" || raw === null) return d;
  const o = raw as Record<string, unknown>;
  return {
    view: oneOf(VIEWS, o.view, d.view),
    node: str(o.node),
    horizon: oneOf(HORIZONS, o.horizon, d.horizon),
    by: oneOf<DelegatedBy>(DELEGATED_BY, o.by, d.by),
    inboxBy: oneOf<InboxBy>(INBOX_BY, o.inboxBy, d.inboxBy),
    attention: o.attention === true,
    filter: typeof o.filter === "string" ? o.filter : "",
    folded: strings(o.folded),
    selected: str(o.selected),
    back: Array.isArray(o.back)
      ? o.back
          .filter((p): p is Place => typeof p === "object" && p !== null)
          .map((p) => ({ view: oneOf(VIEWS, (p as Place).view, "strategic"), node: str((p as Place).node) }))
          .slice(-MAX_BACK)
      : [],
    layout: layoutOf(o.layout),
    closed: strings(o.closed),
    opened: strings(o.opened),
    blindOpen: o.blindOpen === true,
  };
}
