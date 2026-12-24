// The outline of a passage: one line around all of its lines of text, as steps
// where they begin or end at different places.

const SPACE = 2;

/** Boxes on the same line of text as one. */
function linesOf(boxes) {
  const lines = [];
  for (const box of boxes) {
    const last = lines.at(-1);
    const shared = last ? Math.min(last.bottom, box.bottom) - Math.max(last.top, box.top) : 0;
    if (last && shared > Math.min(last.bottom - last.top, box.bottom - box.top) / 2) {
      last.left = Math.min(last.left, box.left);
      last.right = Math.max(last.right, box.right);
      last.top = Math.min(last.top, box.top);
      last.bottom = Math.max(last.bottom, box.bottom);
    } else lines.push({ ...box });
  }
  return lines;
}

/** SVG paths around boxes ({left, top, right, bottom}) given in reading order. */
export function outlinePaths(boxes, space = SPACE) {
  const groups = [];
  for (const line of linesOf(boxes)) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    const follows = last && line.top > last.top && line.top - last.bottom < (last.bottom - last.top) * 1.5 &&
      Math.min(last.right, line.right) > Math.max(last.left, line.left);
    if (follows) group.push(line);
    else groups.push([line]);
  }
  const at = value => Math.round(value * 10) / 10;
  return groups.map(group => {
    const first = group[0];
    const last = group.at(-1);
    const between = group.slice(1).map((line, index) => at((group[index].bottom + line.top) / 2));
    let path = `M${at(first.left - space)} ${at(first.top - space)}H${at(first.right + space)}`;
    between.forEach((y, index) => { path += `V${y}H${at(group[index + 1].right + space)}`; });
    path += `V${at(last.bottom + space)}H${at(last.left - space)}`;
    for (let index = between.length - 1; index >= 0; index -= 1) path += `V${between[index]}H${at(group[index].left - space)}`;
    return `${path}Z`;
  });
}
