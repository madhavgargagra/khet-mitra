const minimumSide = .18;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function adjustPhotoCrop(frame, handle, dx, dy) {
  if (handle === 'move') {
    const width = frame.right - frame.left;
    const height = frame.bottom - frame.top;
    const left = clamp(frame.left + dx, 0, 1 - width);
    const top = clamp(frame.top + dy, 0, 1 - height);
    return { left, top, right: left + width, bottom: top + height };
  }
  return {
    left: handle.includes('w') ? clamp(frame.left + dx, 0, frame.right - minimumSide) : frame.left,
    top: handle.includes('n') ? clamp(frame.top + dy, 0, frame.bottom - minimumSide) : frame.top,
    right: handle.includes('e') ? clamp(frame.right + dx, frame.left + minimumSide, 1) : frame.right,
    bottom: handle.includes('s') ? clamp(frame.bottom + dy, frame.top + minimumSide, 1) : frame.bottom,
  };
}

export function keepsCenteredScanView(frame, width, height, fraction) {
  const side = Math.min(width, height) * fraction;
  const x = (width - side) / 2;
  const y = (height - side) / 2;
  return frame.left * width <= x && frame.top * height <= y &&
    frame.right * width >= x + side && frame.bottom * height >= y + side;
}
