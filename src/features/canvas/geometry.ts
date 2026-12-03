/** Where floating edges start and end, and where new cards go. Pure. */
import type { XYPosition } from "@xyflow/react";
import { NODE_SIZE, type Box } from "@/domain/canvas-layout";

/** Radius of the dot that stands for a node when the zoom is far out. */
export const DOT_RADIUS = 20;

/** A node as an edge sees it. */
export interface End extends Box {
  /** Drawn as a dot in the middle of its box. */
  dot?: boolean;
}

/** Room between the line and the node it reaches. */
const GAP = 4;

const centerOf = (b: Box): XYPosition => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Where the line from the centre of the box to `toward` leaves the box. */
function borderPoint(box: Box, toward: XYPosition): XYPosition {
  const c = centerOf(box);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const scale = Math.min((box.w / 2 + GAP) / Math.abs(dx), (box.h / 2 + GAP) / Math.abs(dy));
  return { x: c.x + dx * scale, y: c.y + dy * scale };
}

function circlePoint(box: Box, toward: XYPosition): XYPosition {
  const c = centerOf(box);
  const length = Math.hypot(toward.x - c.x, toward.y - c.y);
  if (length === 0) return c;
  const scale = (DOT_RADIUS + GAP) / length;
  return { x: c.x + (toward.x - c.x) * scale, y: c.y + (toward.y - c.y) * scale };
}

export interface Line {
  from: XYPosition;
  to: XYPosition;
  middle: XYPosition;
  /** Direction of arrival, in degrees. */
  angle: number;
  path: string;
}

/**
 * The line between two nodes, from border to border. `bend` moves the middle
 * sideways, so that an annotation does not lie on top of a relation.
 */
export function edgeLine(source: End, target: End, bend = 0): Line {
  const a = centerOf(source);
  const b = centerOf(target);
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const control = {
    x: (a.x + b.x) / 2 - ((b.y - a.y) / length) * bend,
    y: (a.y + b.y) / 2 + ((b.x - a.x) / length) * bend,
  };
  const reach = (end: End, toward: XYPosition) => (end.dot ? circlePoint(end, toward) : borderPoint(end, toward));
  const from = reach(source, bend ? control : b);
  const to = reach(target, bend ? control : a);
  const before = bend ? control : from;
  const middle = bend
    ? { x: (from.x + 2 * control.x + to.x) / 4, y: (from.y + 2 * control.y + to.y) / 4 }
    : { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  return {
    from,
    to,
    middle,
    angle: (Math.atan2(to.y - before.y, to.x - before.x) * 180) / Math.PI,
    path: bend
      ? `M${from.x},${from.y} Q${control.x},${control.y} ${to.x},${to.y}`
      : `M${from.x},${from.y} L${to.x},${to.y}`,
  };
}

/** Room a new card takes, with space around it for the label of a line between two. */
const CELL = { w: NODE_SIZE.evidence.w + 120, h: NODE_SIZE.evidence.h + 88 };

/** Free places for new cards, in a grid that spirals out of a point. */
export function openSpots(center: XYPosition, count: number, taken: Box[]): XYPosition[] {
  const isFree = (x: number, y: number) =>
    taken.every((b) => x + CELL.w <= b.x || b.x + b.w <= x || y + CELL.h <= b.y || b.y + b.h <= y);
  const spots: XYPosition[] = [];
  for (let ring = 0; spots.length < count; ring++) {
    for (let row = -ring; row <= ring; row++) {
      for (let col = -ring; col <= ring; col++) {
        if (Math.max(Math.abs(row), Math.abs(col)) !== ring) continue;
        const x = Math.round(center.x + col * CELL.w);
        const y = Math.round(center.y + row * CELL.h);
        if (isFree(x, y) && spots.length < count) spots.push({ x, y });
      }
    }
  }
  return spots;
}
