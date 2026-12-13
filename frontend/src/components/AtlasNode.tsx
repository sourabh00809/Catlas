import { memo } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { ChevronDown, ChevronUp, Loader2 } from "lucide-react";

import { shortPath } from "../lib/format";
import { languageIconColor, languageIconFor, colorIconFor } from "../lib/languageIcons";
import type { GraphNode } from "../lib/types";
import { cn } from "../lib/utils";
import { nodeVisual } from "../lib/visuals";
import { useAtlasStore } from "../store/useAtlasStore";

/**
 * Direction of a call/relation relative to the card that is currently hovered
 * or selected. `incoming` means the focused item points at this card, so the
 * edge arrives here; `outgoing` means this card points at the focused item.
 * `mutual` means both directions exist and one arrow alone would be ambiguous.
 */
export type LinkRole = "incoming" | "outgoing" | "mutual";

export interface AtlasNodeData extends Record<string, unknown> {
  node: GraphNode;
  dimmed?: boolean;
  expanded?: boolean;
  expanding?: boolean;
  childCount?: number;
  canExpand?: boolean;
  onToggleExpand?: (nodeId: string) => void | Promise<void>;
  /** Set on cards connected to the hovered/selected card, in that direction. */
  linkRole?: LinkRole;
  /** Opacity applied to unconnected cards while a card is focused; default 0.3. */
  dimmedOpacity?: number;
  /** Relation colour used for the animated boundary and the badge. */
  linkColor?: string;
  /** Relation types behind the affordance, e.g. ["CALLS"]. */
  linkTypes?: string[];
  /** Name of the hovered/selected card, for readable badge tooltips. */
  linkSourceName?: string | null;
  /** Whether marching-dash animation should run; boundaries still render. */
  linkAnimationEnabled?: boolean;
}

export type AtlasFlowNode = Node<AtlasNodeData, "atlas">;

/** Every card can join from any side; routing picks the closest available pair. */
export const CONNECTION_SIDES = [
  Position.Top,
  Position.Right,
  Position.Bottom,
  Position.Left,
] as const;
export type ConnectionSide = (typeof CONNECTION_SIDES)[number];

export interface GroupFlowNodeData extends Record<string, unknown> {
  label: string;
  /** Parent node whose contents are grouped; null for a temporary selection. */
  parentId: string | null;
  parentName?: string | null;
  /** Child ids inside this group; dragging the boundary moves the whole group. */
  childCount: number;
  childIds: string[];
  /** Expansion groups mirror a parent's contents; manual groups are user-made. */
  kind: "expansion" | "manual" | "auto";
  // Box geometry is always derived automatically from rendered members.
  // There is intentionally no manual-resize callback.
}

export type GroupFlowNode = Node<GroupFlowNodeData, "groupBoundary">;
export type GraphFlowNode = AtlasFlowNode | GroupFlowNode;

function AtlasNodeComponent({ data, selected }: NodeProps<AtlasFlowNode>) {
  const node = data.node;
  const dimmed = Boolean(data.dimmed);
  const expanded = Boolean(data.expanded);
  const expanding = Boolean(data.expanding);
  const childCount = Number(data.childCount ?? node.child_count ?? 0);
  const canExpand = Boolean(data.canExpand);
  const visual = nodeVisual(node.type);
  const theme = useAtlasStore((state) => state.theme);
  const typeChipColor =
    theme === "light"
      ? `color-mix(in srgb, ${visual.color} 45%, black)`
      : visual.color;
  const Icon = visual.icon;
  const brandIcon = languageIconFor(node);
  const colorIcon = colorIconFor(node);
  const hasBrandLogo = Boolean(colorIcon || brandIcon);
  const brandColor = brandIcon
    ? languageIconColor(brandIcon, visual.color)
    : visual.color;
  const iconColor = brandIcon ? brandColor : visual.color;
  const rawSubtitle = node.file_path ? shortPath(node.file_path, 2) : node.qualified_name;
  // Do not repeat the title or the type as a subtitle on project/folder cards.
  const subtitle =
    rawSubtitle && rawSubtitle !== node.name && rawSubtitle !== visual.label
      ? rawSubtitle
      : null;
  const showExpand = childCount > 0 && canExpand;

  const linkRole = data.linkRole;
  const linkColor = data.linkColor ?? "#2AD1C5";
  const linkTypes = data.linkTypes ?? [];
  const linkSourceName = data.linkSourceName ?? "the focused item";
  const linkAnimationEnabled = data.linkAnimationEnabled ?? true;
  const dimmedOpacity = data.dimmedOpacity ?? 0.3;
  const linkTypeLabel = linkTypes.length > 0 ? linkTypes.join(" / ") : "link";
  const linkTitle = linkRole
    ? linkRole === "incoming"
      ? `Incoming ${linkTypeLabel} from ${linkSourceName}`
      : linkRole === "outgoing"
        ? `Outgoing ${linkTypeLabel} to ${linkSourceName}`
        : `Links both ways with ${linkSourceName} (${linkTypeLabel})`
    : undefined;
  const linkBadgeText =
    linkRole === "mutual" ? "i/o" : linkRole === "incoming" ? "i" : linkRole === "outgoing" ? "o" : "";

  return (
    <div
      className={cn(
        "atlas-node-card group relative flex h-full w-full items-center gap-3 overflow-hidden rounded-lg border bg-card/95 px-3.5 text-left shadow-sm transition-[opacity,border-color,box-shadow] duration-150",
        selected
          ? "selected-card border-accent/70 shadow-md shadow-accent/15 ring-1 ring-accent/35"
          : expanded
            ? "expanded-card border-accent/30"
            : "border-border",
      )}
      title={node.description ?? node.qualified_name}
      style={{
        ...(linkRole
          ? {
              borderColor: `${linkColor}aa`,
              boxShadow: `0 0 0 1px ${linkColor}40, 0 0 14px ${linkColor}26`,
            }
          : {}),
        ...(dimmed && !selected ? { opacity: dimmedOpacity } : {}),
      }}
    >
      {CONNECTION_SIDES.map((side) => (
        <Handle
          key={`target-${side}`}
          id={`target-${side}`}
          type="target"
          position={side}
          className="!opacity-0"
        />
      ))}
      {CONNECTION_SIDES.map((side) => (
        <Handle
          key={`source-${side}`}
          id={`source-${side}`}
          type="source"
          position={side}
          className="!opacity-0"
        />
      ))}

      {linkRole ? (
        // Marching-dash ring: the card's boundary itself becomes an arrow-flow
        // lane, coloured by the connecting relation. Pointer events stay off so
        // the ring never steals a click from the card.
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          aria-hidden="true"
          focusable="false"
        >
          <rect
            x={1}
            y={1}
            rx={8}
            ry={8}
            fill="none"
            stroke={linkColor}
            strokeWidth={1.6}
            strokeDasharray="7 5"
            strokeLinecap="round"
            className={cn(
              "link-flow-line",
              !linkAnimationEnabled && "link-flow-static",
              linkRole === "outgoing" && "link-flow-reverse",
            )}
            style={{ width: "calc(100% - 2px)", height: "calc(100% - 2px)" }}
          />
        </svg>
      ) : null}

      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center"
        style={{
          color: iconColor,
          // A real brand logo is the icon: keep its own shape and colours, and
          // drop the tinted tile/border that is only there to frame a generic
          // Lucide glyph.
          ...(hasBrandLogo
            ? {}
            : {
                borderRadius: visual.iconRadius,
                backgroundColor: `${iconColor}18`,
                boxShadow: `inset 0 0 0 1px ${iconColor}33`,
              }),
        }}
        title={(colorIcon?.title ?? brandIcon?.title) ? `${colorIcon?.title ?? brandIcon?.title} · ${visual.label}` : visual.label}
      >
        {colorIcon ? (
          <img
            src={colorIcon.src}
            alt=""
            aria-hidden="true"
            draggable={false}
            width={28}
            height={28}
            className={cn(
              "brand-logo h-7 w-7 max-h-full max-w-full object-contain",
              colorIcon.themeAdaptive && "brand-logo-adaptive",
            )}
          />
        ) : brandIcon ? (
          <svg
            viewBox="0 0 24 24"
            width={24}
            height={24}
            aria-hidden="true"
            focusable="false"
            className="brand-logo h-6 w-6 max-h-full max-w-full"
          >
            <path d={brandIcon.path} fill="currentColor" />
          </svg>
        ) : (
          <Icon size={19} strokeWidth={1.9} />
        )}
      </span>

      <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 py-2">
        <span
          className="truncate pr-9 text-[0.9375rem] font-semibold leading-tight text-foreground"
          title={node.name}
        >
          {node.name}
        </span>

        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="inline-flex shrink-0 items-center rounded-full border px-1.5 py-px text-[0.5625rem] font-semibold uppercase tracking-[0.12em]"
            style={{
              backgroundColor: `${visual.color}16`,
              borderColor: `${visual.color}30`,
              color: typeChipColor,
            }}
          >
            {visual.label}
          </span>

          {linkRole ? (
            // Tiny direction tag: "i" = an edge arrives here from the focused
            // card, "o" = this card calls the focused one, "i/o" = both.
            <span
              className="link-badge inline-flex h-[1.05rem] shrink-0 items-center justify-center rounded-full border px-1 text-[0.5625rem] font-bold leading-none"
              style={{
                backgroundColor: `${linkColor}22`,
                borderColor: `${linkColor}66`,
                color: linkColor,
              }}
              title={linkTitle}
              aria-label={linkTitle}
            >
              {linkBadgeText}
            </span>
          ) : null}
        </div>

        {subtitle ? (
          <div
            className="truncate font-mono text-[0.6875rem] leading-none text-muted-foreground/75"
            title={subtitle}
          >
            {subtitle}
          </div>
        ) : null}
      </div>

      {showExpand ? (
        <button
          type="button"
          className={cn(
            "node-expand nodrag nopan absolute right-2 top-2 inline-flex h-6 min-w-[34px] items-center justify-center gap-0.5 rounded-full border bg-background/80 px-2 text-[0.625rem] font-semibold shadow-sm backdrop-blur transition-colors",
            expanded
              ? "border-accent/45 text-accent hover:bg-accent/15 hover:border-accent"
              : "border-border/70 text-muted-foreground hover:bg-accent/15 hover:border-accent hover:text-accent",
          )}
          title={
            expanded
              ? `Hide ${childCount} contents`
              : `Show ${childCount} contents`
          }
          aria-label={expanded ? "Collapse contents" : "Expand contents"}
          onClick={(event) => {
            event.stopPropagation();
            void data.onToggleExpand?.(node.id);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {expanding ? (
            <Loader2 size={12} className="animate-spin" />
          ) : expanded ? (
            <ChevronUp size={12} />
          ) : (
            <ChevronDown size={12} />
          )}
          {childCount}
        </button>
      ) : null}
    </div>
  );
}

export const AtlasNode = memo(AtlasNodeComponent);
