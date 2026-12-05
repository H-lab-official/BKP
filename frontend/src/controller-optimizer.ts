import {
  calculateControllerRisks,
  type Controller,
} from "./controller-model.ts";

export interface ChannelOptimization {
  channels: Record<string, number>;
  before: number;
  after: number;
  radius: number;
  uniqueChannels: number;
  optimal: boolean;
}

// A valid eight-coloring uses channels 1,11,...,71 (hardware tops out at 72). A channel can be reused only
// outside the configured proximity graph. Finding a global minimum for a dense
// graph is not guaranteed; zero conflicts is the provable optimum.
export function optimizeControllerChannels(
  controllers: Controller[],
  radius: number,
): ChannelOptimization {
  const n = controllers.length;
  const links: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      if (
        Math.hypot(
          controllers[i].position.x - controllers[j].position.x,
          controllers[i].position.y - controllers[j].position.y,
        ) <= radius
      ) {
        links[i].push(j);
        links[j].push(i);
      }
  const before = calculateControllerRisks(controllers, radius).length;
  let bestChannels = controllers.map((c) => c.channel),
    bestCount = before;
  // A plan holding a channel the hardware lacks must be replaced, even if risks rise.
  const legacy = controllers.some((c) => c.channel > 72);
  if (legacy) bestCount = Infinity;
  let seed = 20261125;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const conflicts = (colors: number[]) =>
    links.reduce(
      (s, ns, i) =>
        s + ns.filter((j) => j > i && colors[i] === colors[j]).length,
      0,
    );
  const consider = (colors: number[]) => {
    const count = conflicts(colors);
    if (count < bestCount) {
      bestCount = count;
      bestChannels = colors.map((c) => 1 + c * 10);
    }
  };
  if (before > 0 || legacy) {
    // Quantization cannot add conflicts: equal bins span at most nine channel numbers.
    const quantized = controllers.map((c) =>
      Math.min(7, Math.floor((c.channel - 1) / 10)),
    );
    consider(quantized);
    for (let restart = 0; restart < 20 && bestCount > 0; restart++) {
      const colors = Array(n).fill(-1);
      // Saturation-degree greedy coloring, randomized at equal-priority choices.
      const tie = Array.from({ length: n }, () => random());
      for (let step = 0; step < n; step++) {
        let chosen = -1,
          priority = -Infinity;
        for (let i = 0; i < n; i++)
          if (colors[i] < 0) {
            const saturation = new Set(
              links[i].map((j) => colors[j]).filter((c) => c >= 0),
            ).size;
            const score = saturation * 10000 + links[i].length * 10 + tie[i];
            if (score > priority) {
              priority = score;
              chosen = i;
            }
          }
        const counts = Array(8).fill(0);
        links[chosen].forEach((j) => {
          if (colors[j] >= 0) counts[colors[j]]++;
        });
        const min = Math.min(...counts),
          choices = counts
            .map((v, c) => (v === min ? c : -1))
            .filter((c) => c >= 0);
        colors[chosen] = choices[Math.floor(random() * choices.length)];
      }
      consider(colors);
      let current = conflicts(colors),
        localBest = current,
        stagnant = 0;
      for (let step = 0; step < 100000 && bestCount > 0; step++) {
        let a = Math.floor(random() * n);
        // Prefer conflicted vertices; occasional unconstrained moves escape local minima.
        if (random() < 0.9) {
          for (let attempt = 0; attempt < 12; attempt++) {
            const candidate = Math.floor(random() * n);
            if (links[candidate].some((j) => colors[j] === colors[candidate])) {
              a = candidate;
              break;
            }
          }
        }
        const next = Math.floor(random() * 8),
          old = colors[a];
        if (next === old) continue;
        const delta =
          links[a].filter((j) => colors[j] === next).length -
          links[a].filter((j) => colors[j] === old).length;
        const temperature = 0.08 + 1.2 * (1 - (step % 10000) / 10000);
        if (delta <= 0 || random() < Math.exp(-delta / temperature)) {
          colors[a] = next;
          current += delta;
        }
        if (current < localBest) {
          localBest = current;
          consider(colors);
          stagnant = 0;
        } else stagnant++;
        if (stagnant > 15000) break;
      }
    }
  }
  const channels = Object.fromEntries(
    controllers.map((c, i) => [c.id, bestChannels[i]]),
  );
  const after = calculateControllerRisks(
    controllers.map((c) => ({ ...c, channel: channels[c.id] })),
    radius,
  ).length;
  if (!legacy && after > before) throw new Error("ผลการจัดเพิ่มคู่เสี่ยง จึงไม่ใช้ผลนี้");
  return {
    channels,
    before,
    after,
    radius,
    uniqueChannels: new Set(bestChannels).size,
    optimal: after === 0,
  };
}
