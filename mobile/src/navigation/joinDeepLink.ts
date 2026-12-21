export type JoinDeepLinkKind = 'event' | 'group';

export interface ParsedJoinDeepLink {
  kind: JoinDeepLinkKind;
  token: string;
}

/** Parse `/join/:token` vs `/join/g/:token` from a URL path. Group wins. */
export function parseJoinPath(path: string): ParsedJoinDeepLink | null {
  const cleaned = path.replace(/^\//, '').split('?')[0]?.split('#')[0] ?? '';
  const group = cleaned.match(/^join\/g\/([^/]+)$/);
  if (group?.[1]) {
    return { kind: 'group', token: decodeURIComponent(group[1]) };
  }
  const event = cleaned.match(/^join\/([^/]+)$/);
  if (event?.[1] && event[1] !== 'g') {
    return { kind: 'event', token: decodeURIComponent(event[1]) };
  }
  return null;
}
