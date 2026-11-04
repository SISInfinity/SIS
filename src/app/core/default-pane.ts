import type { ModuleDef, PageDef, PaneAction, PaneGroup, PaneTab } from './models';
import { pageIcon } from './registry';

const DEFAULT_MENUS = ['Transactions', 'Masters', 'Inquiries', 'Setup'];
const R = 'record' as const;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Action pane for any list or record page without its own: the page's commands first,
 * then one tab per menu of the module (its other pages, grouped by sub-menu), then Options.
 * Same shape as Released Products, so every master and transaction page works the same way.
 */
export function defaultPane(mod: ModuleDef, page: PageDef): PaneTab[] {
  const noun = cap(page.noun);
  const tabs: PaneTab[] = [{
    name: noun, groups: [
      { name: 'Maintain', actions: [
        { label: `New ${page.noun}`, icon: 'plus', run: 'new', changes: true },
        { label: 'Edit', icon: 'edit', run: 'edit', needsRecord: true, on: 'list' },
        { label: 'Save', icon: 'save', run: 'save', changes: true, on: R },
        { label: 'Delete', icon: 'trash', run: 'delete', needsRecord: true, changes: true, danger: true },
      ] },
      { name: 'View', actions: [
        { label: 'Expand all', icon: 'expand-all', run: 'expand', on: R },
        { label: 'Collapse all', icon: 'collapse-all', run: 'collapse', on: R },
        { label: `All ${page.name.toLowerCase()}`, icon: 'chevron-left', run: 'close', on: R },
        { label: 'Export to Excel', icon: 'download', run: 'export', on: 'list' },
      ] },
    ],
  }];

  const menus = [...(mod.menus ?? DEFAULT_MENUS)];
  for (const p of mod.pages) if (!menus.includes(p.group)) menus.push(p.group);
  for (const menu of menus) {
    const pages = mod.pages.filter((p) => p.id !== page.id && (p.group === menu || p.alsoIn?.includes(menu)));
    if (!pages.length) continue;
    const groups = new Map<string, PaneAction[]>();
    for (const p of pages) {
      const g = p.group === menu && p.subgroup ? p.subgroup : menu;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push({ label: p.name, icon: pageIcon(p), go: p.id });
    }
    tabs.push({ name: menu, groups: [...groups].map(([name, actions]): PaneGroup => ({ name, actions })) });
  }

  tabs.push({ name: 'Options', groups: [
    { name: 'Page', actions: [
      { label: 'Refresh', icon: 'refresh', run: 'refresh' },
      { label: 'Add to favorites', icon: 'star', run: 'favorite' },
      { label: 'Pin or unpin header', icon: 'pin', run: 'pin' },
      { label: 'Pin or unpin column titles', icon: 'columns', run: 'pin-items', on: 'list' },
      { label: 'Pin or unpin details', icon: 'pin', run: 'pin-items', on: 'record' },
    ] },
    { name: 'Share', actions: [
      { label: 'Copy link', icon: 'endpoint', run: 'copy-link' },
      { label: 'Print', icon: 'file', run: 'print' },
    ] },
  ] });
  return tabs;
}

/** Options shared by every page's action pane. */
export function copyLink(done: (msg: string) => void) {
  const url = location.href;
  if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => done('Link copied.'), () => done(url));
  else done(url);
}
