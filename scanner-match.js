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
