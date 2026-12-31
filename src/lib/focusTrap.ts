// Keeping Tab inside an open layer (the bookshelf's open book, the full journey map): from the last focusable back to
// the first (Shift+Tab the other way), and back in if focus is somewhere else; null = let the browser move it.
export function trapFocus(index: number, count: number, shift: boolean): number | null {
  if (count <= 0) return null;
  if (!shift && index >= count - 1) return 0;
  if (shift && index <= 0) return count - 1;
  if (index < 0) return 0;
  return null;
}
