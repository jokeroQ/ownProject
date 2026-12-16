export const memoContentLimit = 8000;

export function memoPattern(text: string, global = false) {
  const literal = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return literal ? new RegExp(`(${literal})`, global ? 'giu' : 'iu') : null;
}
