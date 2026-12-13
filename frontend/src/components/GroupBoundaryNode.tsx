import { useState } from "react";
import { Handle, type NodeProps } from "@xyflow/react";

import { CONNECTION_SIDES, type GroupFlowNode } from "./AtlasNode";

/**
 * Physical boundary around a group of items.
 *
 * The whole box is a real React Flow node: dragging it moves its entire
 * rendered entity (box, direct children, and descendant boxes/items) together.
 * Box size is derived automatically from rendered members; there are no
 * manual resize handles.
 */
export function GroupBoundaryNode({ data, selected }: NodeProps<GroupFlowNode>) {
  const [hovered, setHovered] = useState(false);
  const manual = data.kind === "manual";
  const auto = data.kind === "auto";
  return (
    <div
      className={
        "group-boundary pointer-events-auto relative h-full w-full rounded-xl border bg-accent/[0.035] transition-colors " +
        (manual
          ? "border-dashed border-accent/45 "
          : auto
            ? "border-dashed border-accent/25 bg-accent/[0.02] "
            : "border-dashed border-accent/35 ") +
        (selected || hovered ? "border-accent/70 bg-accent/[0.06] " : "")
      }
      title={data.label}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/*
       * Invisible handles give React Flow anchor points for the aggregate/
       * contains arrows. A boundary without handles silently drops every edge
       * that targets it, which would make a group look disconnected.
       */}
      {CONNECTION_SIDES.map((side) => (
        <Handle
          key={`target-${side}`}
          id={`target-${side}`}
          type="target"
          position={side}
          className="!pointer-events-none !opacity-0"
        />
      ))}
      {CONNECTION_SIDES.map((side) => (
        <Handle
          key={`source-${side}`}
          id={`source-${side}`}
          type="source"
          position={side}
          className="!pointer-events-none !opacity-0"
        />
      ))}
      <span className="pointer-events-none absolute left-2 top-1.5 block max-w-[calc(100%-1rem)] truncate rounded-md bg-card/90 px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide text-accent shadow-sm">
        {data.label}
      </span>
      {manual ? (
        <span className="pointer-events-none absolute bottom-1 left-2 text-[0.5625rem] uppercase tracking-wide text-accent/70">
          temporary · drag to move all
        </span>
      ) : null}
    </div>
  );
}
