import { placements } from "./venue-geometry.ts";
export type LineMode = "direct" | "aisles";
export type XY = { x: number; y: number };
export const routingObstacles = [
  ...placements.map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h })),
  { x: 188, y: 349, w: 824, h: 62 },
  { x: 78, y: 307, w: 112, h: 146 },
  { x: 1010, y: 307, w: 112, h: 146 },
  { x: 515, y: 30, w: 170, h: 83 },
  { x: 64, y: 303, w: 8, h: 154 },
  { x: 1128, y: 303, w: 8, h: 154 },
];
const pad = 2.5;
const boxes = routingObstacles.map((r) => ({
  x: r.x - pad,
  y: r.y - pad,
  w: r.w + 2 * pad,
  h: r.h + 2 * pad,
}));
const inside = (p: XY, r: { x: number; y: number; w: number; h: number }) =>
  p.x > r.x + 1e-6 &&
  p.x < r.x + r.w - 1e-6 &&
  p.y > r.y + 1e-6 &&
  p.y < r.y + r.h - 1e-6;
const distance = (a: XY, b: XY) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
function clear(a: XY, b: XY) {
  return !boxes.some((r) =>
    a.x === b.x
      ? a.x > r.x + 1e-6 &&
        a.x < r.x + r.w - 1e-6 &&
        Math.max(a.y, b.y) > r.y + 1e-6 &&
        Math.min(a.y, b.y) < r.y + r.h - 1e-6
      : a.y === b.y
        ? a.y > r.y + 1e-6 &&
          a.y < r.y + r.h - 1e-6 &&
          Math.max(a.x, b.x) > r.x + 1e-6 &&
          Math.min(a.x, b.x) < r.x + r.w - 1e-6
        : true,
  );
}
const xs = [
    ...new Set([24, 1176, ...boxes.flatMap((r) => [r.x, r.x + r.w])]),
  ].sort((a, b) => a - b),
  ys = [...new Set([8, 742, ...boxes.flatMap((r) => [r.y, r.y + r.h])])].sort(
    (a, b) => a - b,
  );
const width = xs.length,
  nodes: XY[] = ys.flatMap((y) => xs.map((x) => ({ x, y }))),
  free = nodes.map((p) => !boxes.some((r) => inside(p, r))),
  edges = nodes.map(() => [] as { id: number; cost: number }[]);
for (let i = 0; i < nodes.length; i++) {
  if (!free[i]) continue;
  for (const j of [
    i % width < width - 1 ? i + 1 : -1,
    i + width < nodes.length ? i + width : -1,
  ])
    if (j >= 0 && free[j] && clear(nodes[i], nodes[j])) {
      const cost = distance(nodes[i], nodes[j]);
      edges[i].push({ id: j, cost });
      edges[j].push({ id: i, cost });
    }
}
function neighbours(v: number, values: number[]) {
  const i = values.findIndex((n) => n >= v);
  return [
    ...new Set([
      Math.max(0, i < 0 ? values.length - 1 : i - 1),
      i < 0 ? values.length - 1 : i,
    ]),
  ];
}
function attachments(p: XY) {
  const exits: XY[] = [];
  if (!boxes.some((r) => inside(p, r))) exits.push(p);
  else
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      let q = { ...p };
      for (let k = 0; k <= boxes.length; k++) {
        const containing = boxes.filter((r) => inside(q, r));
        if (!containing.length) {
          exits.push(q);
          break;
        }
        if (dx)
          q.x =
            dx < 0
              ? Math.min(...containing.map((r) => r.x))
              : Math.max(...containing.map((r) => r.x + r.w));
        else
          q.y =
            dy < 0
              ? Math.min(...containing.map((r) => r.y))
              : Math.max(...containing.map((r) => r.y + r.h));
      }
    }
  const result = new Map<number, { cost: number; path: XY[] }>();
  for (const exit of exits)
    for (const ix of neighbours(exit.x, xs))
      for (const iy of neighbours(exit.y, ys)) {
        const id = iy * width + ix;
        if (!free[id]) continue;
        const n = nodes[id];
        for (const bend of [
          { x: exit.x, y: n.y },
          { x: n.x, y: exit.y },
        ])
          if (clear(exit, bend) && clear(bend, n)) {
            // Only the endpoint escape is allowed inside its containing zone; never cross a third zone.
            const crossed = boxes.some(
              (r) => !inside(p, r) && !clearExcept(p, exit, r),
            );
            if (crossed) continue;
            const path = [p, exit, bend, n],
              cost = path
                .slice(1)
                .reduce((s, v, i) => s + distance(path[i], v), 0);
            if (!result.has(id) || result.get(id)!.cost > cost)
              result.set(id, { cost, path });
          }
      }
  return result;
}
function clearExcept(
  a: XY,
  b: XY,
  r: { x: number; y: number; w: number; h: number },
) {
  return a.x === b.x
    ? !(
        a.x > r.x + 1e-6 &&
        a.x < r.x + r.w - 1e-6 &&
        Math.max(a.y, b.y) > r.y + 1e-6 &&
        Math.min(a.y, b.y) < r.y + r.h - 1e-6
      )
    : !(
        a.y > r.y + 1e-6 &&
        a.y < r.y + r.h - 1e-6 &&
        Math.max(a.x, b.x) > r.x + 1e-6 &&
        Math.min(a.x, b.x) < r.x + r.w - 1e-6
      );
}
function simplify(points: XY[]) {
  const out: XY[] = [];
  for (const p of points) {
    if (out.length && distance(out[out.length - 1], p) < 1e-6) continue;
    while (out.length > 1) {
      const a = out[out.length - 2],
        b = out[out.length - 1];
      if (
        (a.x === b.x && b.x === p.x && (b.y - a.y) * (p.y - b.y) >= 0) ||
        (a.y === b.y && b.y === p.y && (b.x - a.x) * (p.x - b.x) >= 0)
      )
        out.pop();
      else break;
    }
    out.push(p);
  }
  return out;
}
const cache = new Map<string, XY[] | null>();
export function routeAisleSegment(a: XY, b: XY): XY[] | null {
  const key = `${a.x},${a.y}:${b.x},${b.y}`;
  if (cache.has(key)) return cache.get(key)!;
  const starts = attachments(a),
    ends = attachments(b),
    cost = new Float64Array(nodes.length).fill(Infinity),
    prev = new Int32Array(nodes.length).fill(-1);
  const heap: { id: number; f: number; g: number }[] = [];
  function push(v: { id: number; f: number; g: number }) {
    heap.push(v);
    let i = heap.length - 1;
    while (i) {
      const parent = (i - 1) >> 1;
      if (heap[parent].f <= v.f) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = v;
  }
  function pop() {
    const first = heap[0],
      last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      while (i * 2 + 1 < heap.length) {
        let child = i * 2 + 1;
        if (child + 1 < heap.length && heap[child + 1].f < heap[child].f)
          child++;
        if (heap[child].f >= last.f) break;
        heap[i] = heap[child];
        i = child;
      }
      heap[i] = last;
    }
    return first;
  }
  for (const [id, start] of starts) {
    cost[id] = start.cost;
    push({ id, g: start.cost, f: start.cost + distance(nodes[id], b) });
  }
  let goal = -1,
    best = Infinity;
  while (heap.length) {
    const cur = pop();
    if (cur.f >= best) break;
    if (cur.g !== cost[cur.id]) continue;
    const end = ends.get(cur.id);
    if (end && cur.g + end.cost < best) {
      best = cur.g + end.cost;
      goal = cur.id;
    }
    for (const edge of edges[cur.id]) {
      const g = cur.g + edge.cost;
      if (g < cost[edge.id]) {
        cost[edge.id] = g;
        prev[edge.id] = cur.id;
        push({ id: edge.id, g, f: g + distance(nodes[edge.id], b) });
      }
    }
  }
  let result: XY[] | null = null;
  if (goal >= 0) {
    const path: number[] = [];
    let i = goal;
    while (i >= 0) {
      path.push(i);
      i = prev[i];
    }
    path.reverse();
    result = simplify([
      ...starts.get(path[0])!.path,
      ...path.map((i) => nodes[i]),
      ...ends.get(goal)!.path.slice().reverse(),
    ]);
  }
  if (cache.size > 3000) cache.clear();
  cache.set(key, result);
  return result;
}
export function routeDisplayPoints(points: XY[], mode: LineMode): XY[] | null {
  if (mode === "direct") return points;
  const result: XY[] = [];
  for (let i = 1; i < points.length; i++) {
    const segment = routeAisleSegment(points[i - 1], points[i]);
    if (!segment) return null;
    result.push(...segment);
  }
  return simplify(result);
}
export function lineCoordinates(points: XY[], mode: LineMode) {
  return (
    routeDisplayPoints(points, mode)
      ?.map((p) => `${p.x},${p.y}`)
      .join(" ") || ""
  );
}
