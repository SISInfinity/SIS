import { MODULES } from './registry';

export interface NavEntry {
  kind: 'module' | 'workspace' | 'page';
  label: string;
  context: string;
  route: string[];
  icon: string;
  keywords: string;
}

/** Flat index of every navigable destination, shared by global search and the command palette. */
export const NAV_INDEX: NavEntry[] = [
  { kind: 'page', label: 'Home', context: 'Dashboard', route: ['/'], icon: 'home', keywords: 'home dashboard start' },
  ...MODULES.flatMap((m) => [
    { kind: 'module' as const, label: m.name, context: m.workspace ? m.workspace.name : `${m.pages.length} pages`, route: moduleRoute(m.id), icon: m.icon, keywords: `${m.name} ${m.summary}`.toLowerCase() },
    ...m.pages.map((p) => ({ kind: 'page' as const, label: p.name, context: m.name, route: ['/m', m.id, p.id], icon: m.icon, keywords: `${p.name} ${m.name} ${p.noun}`.toLowerCase() })),
  ]),
];

/** Modules without a workspace open their first page. */
export function moduleRoute(moduleId: string): string[] {
  const m = MODULES.find((x) => x.id === moduleId);
  if (!m) return ['/'];
  return m.workspace ? ['/m', m.id] : ['/m', m.id, m.pages[0].id];
}

/** Lightweight ranked match: prefix > word-start > substring > subsequence. */
export function score(text: string, q: string): number {
  const t = text.toLowerCase(); const s = q.toLowerCase().trim();
  if (!s) return 1;
  if (t.startsWith(s)) return 100 - t.length * 0.1;
  if (t.includes(' ' + s)) return 80;
  if (t.includes(s)) return 60;
  let i = 0;
  for (const ch of t) if (ch === s[i]) i++;
  return i === s.length ? 20 : 0;
}
