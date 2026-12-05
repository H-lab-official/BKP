// Top-down projection of the zone relationships in the workbook's embedded venue plan.
// Ticket positions inside each zone remain in the imported zone_data, not this drawing.
interface Placement {
  area: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export const placements: Placement[] = [];
const place = (area: string, x: number, y: number, w: number, h: number) =>
  placements.push({ area, x, y, w, h });
for (let i = 0; i < 3; i++) {
  const x = 330 + i * 185;
  place(`A${i + 4}`, x, 233, 170, 92);
  place(`B${i + 8}`, x, 143, 170, 72);
  place(`A${i + 1}`, x, 435, 170, 92);
  place(`B${i + 3}`, x, 545, 170, 72);
}
// Split end blocks: B and C beside the runway, D on their outside edge.
for (const [b, c, d, x, y] of [
  ["B6", "C3", "D5", 216, 233],
  ["B7", "C4", "D6", 886, 233],
  ["B1", "C1", "D1", 216, 435],
  ["B2", "C2", "D2", 886, 435],
] as const) {
  const left = x < 500;
  place(b, left ? x + 57 : x, y, 42, 92);
  place(c, left ? x : x + 49, y + (y > 400 ? 0 : 48), 50, 44);
  place(d, left ? x : x + 49, y + (y > 400 ? 48 : 0), 50, 44);
}
for (const [d, e, x] of [
  ["D7", "E6", 146],
  ["D8", "E7", 894],
] as const) {
  place(e, x, 143, 160, 32);
  place(d, x, 183, 160, 32);
}
for (const [d, e, x] of [
  ["D3", "E1", 146],
  ["D4", "E2", 894],
] as const) {
  place(d, x, 545, 160, 32);
  place(e, x, 585, 160, 32);
}
for (const [areas, x] of [
  [["H3", "G6", "F6"], 146],
  [["G8", "F8", "E8"], 330],
  [["G9", "F9", "E9"], 700],
  [["H4", "G7", "F7"], 894],
] as const)
  areas.forEach((area, i) => place(area, x, 30 + i * 29, 160, 25));
for (const [areas, x, w] of [
  [["F1", "G1", "H1"], 146, 160],
  [["E3", "F3", "G3"], 330, 170],
  [["E4", "F4", "G4"], 515, 170],
  [["E5", "F5", "G5"], 700, 170],
  [["F2", "G2", "H2"], 894, 160],
] as const)
  areas.forEach((area, i) => place(area, x, 650 + i * 29, w, 25));

export const tiers = [
  { letter: "A", color: "#b4d8df", price: 7000 },
  { letter: "B", color: "#e85b66", price: 6500 },
  { letter: "C", color: "#f3cd67", price: 6000 },
  { letter: "D", color: "#e99f9e", price: 5500 },
  { letter: "E", color: "#839edb", price: 5000 },
  { letter: "F", color: "#b2b8c0", price: 4500 },
  { letter: "G", color: "#7fb3a3", price: 3500 },
  { letter: "H", color: "#f3e6b1", price: 2500 },
];
