export interface PageSearchEntry {
  id: string;
  title: string;
  routeTitle: string;
  description: string;
  category: string;
  href: string;
  internal: boolean;
  categoryId?: string;
  icon?: string | null;
}

export function searchTarget(value: string, origin: string) {
  if (!value.startsWith('/') && !/^https?:\/\//i.test(value)) return null;
  if (value.startsWith('//')) return null;
  try {
    const url = new URL(value, origin);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    const internal = url.origin === origin;
    return { href: internal ? url.pathname + url.search + url.hash : url.href, internal };
  } catch {
    return null;
  }
}

const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase();
function scoreToken(value: string, token: string) {
  if (value === token) return 1000;
  if (value.startsWith(token)) return 800;
  const contains = value.indexOf(token);
  if (contains >= 0) return 600 - Math.min(contains, 200);
  // Ordered fuzzy matching: “流图” can find “流程图”, without requiring a new library.
  let cursor = 0,
    start = -1;
  for (const char of token) {
    const index = value.indexOf(char, cursor);
    if (index < 0) return 0;
    if (start < 0) start = index;
    cursor = index + char.length;
  }
  return 200 / (1 + cursor - start - token.length);
}
export function searchPages(entries: PageSearchEntry[], keyword: string) {
  const tokens = normalize(keyword).trim().split(/\s+/u).filter(Boolean);
  if (!tokens.length) return [];
  return entries
    .map((entry, index) => {
      const fields = [
        [entry.title, 5],
        [entry.routeTitle, 4],
        [entry.description, 2],
        [entry.href, 2],
        [entry.category, 1],
      ] as const;
      const normalized = fields.map(([value, weight]) => [normalize(value), weight] as const);
      let score = 0;
      for (const token of tokens) {
        const best = Math.max(
          ...normalized.map(([value, weight]) => scoreToken(value, token) * weight),
        );
        if (!best) return { entry, score: 0, index };
        score += best;
      }
      return { entry, score, index };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.entry);
}
