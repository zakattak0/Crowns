/**
 * Gap between neighbours in a formation, in icon widths: just clear of each
 * other side by side, and far enough apart in rows that a host's men-count
 * label (drawn under it) clears the row below.
 */
const FORMATION_SPACING_X = 0.9;
const FORMATION_SPACING_Y = 1.25;

/**
 * Where each of `count` markers standing together goes, in icon widths from
 * the county's seat: two side by side, three in a triangle, four in a
 * square, and on from there in rows — the shorter ones on top — so every
 * host and colonist in a county can be seen and clicked, never one hidden
 * under another.
 */
export function formationOffsets(count: number): Array<{ x: number; y: number }> {
  if (count <= 1) return [{ x: 0, y: 0 }];
  const rows = count <= 2 ? 1 : Math.ceil(Math.sqrt(count));
  const sizes: number[] = [];
  for (let r = 0; r < rows; r++) {
    // As even as the count allows, with any shortfall in the top rows.
    sizes.push(Math.floor(count / rows) + (r >= rows - (count % rows) ? 1 : 0));
  }
  const offsets: Array<{ x: number; y: number }> = [];
  sizes.forEach((size, r) => {
    const y = (r - (rows - 1) / 2) * FORMATION_SPACING_Y;
    for (let i = 0; i < size; i++) offsets.push({ x: (i - (size - 1) / 2) * FORMATION_SPACING_X, y });
  });
  return offsets;
}
