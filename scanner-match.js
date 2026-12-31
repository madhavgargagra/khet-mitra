const minimumScore = .65;
const minimumMargin = .15;

export function passesMatchThreshold({ score, margin }) {
  return score >= minimumScore && margin >= minimumMargin;
}

export function comparePhotoViews(primary, wider) {
  if (!wider) return primary;
  if (primary.id !== wider.id) return { ...primary, unstable:true };
  return {
    id:primary.id,
    score:Math.min(primary.score, wider.score),
    margin:Math.min(primary.margin, wider.margin),
  };
}

export function resolveReframedMatch(original, reframed) {
  const match = comparePhotoViews(...original);
  if (!reframed.length || (!match.unstable && passesMatchThreshold(match))) return match;
  const focused = confirmPhotoContext(comparePhotoViews(...reframed), original);
  return !focused.unstable && passesMatchThreshold(focused) ? focused : match;
}

export function confirmPhotoContext(candidate, original) {
  const context = comparePhotoViews(...original);
  return context.unstable || context.id !== candidate.id || context.margin < minimumMargin
    ? { ...candidate, unstable: true }
    : candidate;
}

export function greenLeafFrame(rgba, grid, width, height) {
  const columns = Array(grid).fill(0);
  const rows = Array(grid).fill(0);
  let count = 0;
  for (let index = 0; index < grid * grid; index++) {
    const [red, green, blue] = rgba.subarray(index * 4, index * 4 + 3);
    if (green < 38 || green - red < 8 || green - blue < 12) continue;
    columns[index % grid]++;
    rows[Math.floor(index / grid)]++;
    count++;
  }
  if (count < grid * grid * .04 || count > grid * grid * .65) return null;
  const bounds = histogram => {
    let low = 0, high = grid - 1, before = 0, after = 0;
    const trim = count * .04;
    while (before + histogram[low] < trim) before += histogram[low++];
    while (after + histogram[high] < trim) after += histogram[high--];
    return [low / grid, (high + 1) / grid];
  };
  const [left, right] = bounds(columns);
  const [top, bottom] = bounds(rows);
  const leafSpan = Math.max((right - left) * width, (bottom - top) * height);
  const size = leafSpan * 1.15;
  const shorter = Math.min(width, height);
  if (size > shorter || size < shorter * .28) return null;
  return {
    x: Math.min(width - size, Math.max(0, (left + right) * width / 2 - size / 2)),
    y: Math.min(height - size, Math.max(0, (top + bottom) * height / 2 - size / 2)),
    size,
  };
}
