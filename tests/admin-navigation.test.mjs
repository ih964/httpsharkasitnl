import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/components/admin/admin-navigation.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
});
const {
  NAVIGATION_ITEMS,
  NAVIGATION_GROUPS,
  DEFAULT_NAVIGATION_PREFERENCES,
  getVisibleNavigation,
  getActiveNavigationItem,
  filterNavigation,
  parseNavigationPreferences,
  getNavigationStorageKey,
  moveNavigationGroup,
} = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

const ids = (items) => items.map((item) => item.id);
const groupOrder = NAVIGATION_GROUPS.map((group) => group.id);

test('all 19 existing destinations remain unique and assigned to a real category or fixed section', () => {
  const existingRoutes = [
    '/admin', '/admin/documenten', '/admin/word-editor', '/admin/pdf-editor', '/admin/demos',
    '/admin/invoices', '/admin/offertes', '/admin/factuur-maker', '/admin/customers', '/admin/tickets',
    '/admin/snelle-toegang', '/admin/domeinen', '/admin/uren', '/admin/wachtwoorden', '/admin/tankprijzen',
    '/admin/parkeren', '/admin/btw-overzicht', '/admin/gebruikers', '/admin/settings',
  ];
  assert.deepEqual(NAVIGATION_ITEMS.map((item) => item.url).sort(), existingRoutes.sort());
  assert.equal(new Set(ids(NAVIGATION_ITEMS)).size, 19);
  assert.equal(new Set(groupOrder).size, 5);
  for (const item of NAVIGATION_ITEMS) {
    assert.ok([...groupOrder, 'start', 'beheer'].includes(item.group), `${item.title} must have a destination group`);
  }
});

test('permission filtering applies before search and excludes admin-only pages even when every module is granted', () => {
  const limited = getVisibleNavigation(false, (module) => ['invoices', 'customers'].includes(module));
  assert.deepEqual(ids(limited), ['invoices', 'customers']);
  assert.deepEqual(filterNavigation(limited, 'word'), []);
  assert.deepEqual(filterNavigation(limited, 'mail'), []);
  assert.equal(getActiveNavigationItem(limited, '/admin/wachtwoorden'), undefined);
  assert.deepEqual(getVisibleNavigation(false, () => false), []);

  const delegated = getVisibleNavigation(false, () => true);
  assert.equal(delegated.length, 13);
  assert.ok(delegated.every((item) => item.module && !item.adminOnly));
  assert.equal(getVisibleNavigation(true, () => { throw new Error('admin needs no per-module checks'); }).length, 19);
});

test('search accepts familiar aliases, punctuation, accents, category names and multiple terms', () => {
  assert.deepEqual(ids(filterNavigation(NAVIGATION_ITEMS, 'kluis')), ['passwords']);
  assert.deepEqual(ids(filterNavigation(NAVIGATION_ITEMS, 'URENREGISTRATIE')), ['time_entries']);
  assert.deepEqual(ids(filterNavigation(NAVIGATION_ITEMS, 'é-mail')), ['mail']);
  assert.deepEqual(ids(filterNavigation(NAVIGATION_ITEMS, 'démó')), ['demos']);
  assert.deepEqual(ids(filterNavigation(NAVIGATION_ITEMS, 'PDF tekst')), ['pdf_editor']);
  assert.deepEqual(ids(filterNavigation(NAVIGATION_ITEMS, 'Administratie')), ['invoices', 'factuur_maker', 'btw_overzicht', 'time_entries']);
  assert.deepEqual(filterNavigation(NAVIGATION_ITEMS, 'pdf benzine'), []);
  const unfiltered = filterNavigation(NAVIGATION_ITEMS, '   ');
  assert.deepEqual(unfiltered, NAVIGATION_ITEMS);
  assert.notEqual(unfiltered, NAVIGATION_ITEMS, 'filter must not expose the original array for sorting');
});

test('active item honors root and path boundaries while preserving mailbox deep links and nested destinations', () => {
  assert.equal(getActiveNavigationItem(NAVIGATION_ITEMS, '/admin')?.id, 'dashboard');
  assert.equal(getActiveNavigationItem(NAVIGATION_ITEMS, '/admin/')?.id, 'dashboard');
  assert.equal(getActiveNavigationItem(NAVIGATION_ITEMS, '/admin/invoices/123')?.id, 'invoices');
  assert.equal(getActiveNavigationItem(NAVIGATION_ITEMS, '/admin/snelle-toegang?mailbox=info#inbox')?.id, 'mail');
  assert.equal(getActiveNavigationItem(NAVIGATION_ITEMS, '/admin/invoices-other'), undefined);
  assert.equal(getActiveNavigationItem(NAVIGATION_ITEMS, '/administrator'), undefined);
  assert.equal(getActiveNavigationItem(NAVIGATION_ITEMS, '/admin/unknown'), undefined);
  const detail = { id: 'detail', title: 'Detail', url: '/admin/invoices/detail', group: 'administratie' };
  assert.equal(getActiveNavigationItem([...NAVIGATION_ITEMS, detail], '/admin/invoices/detail/123')?.id, 'detail');
});

test('malformed, unsupported and incomplete saved preferences recover without sharing mutable defaults', () => {
  for (const input of [null, undefined, [], 1, true, '', '{broken', 'null', '{}', { version: 2, collapsed: true }, { version: '1' }]) {
    assert.deepEqual(parseNavigationPreferences(input), DEFAULT_NAVIGATION_PREFERENCES);
  }
  const first = parseNavigationPreferences(null);
  first.favorites.pop();
  first.groupOrder.reverse();
  assert.deepEqual(parseNavigationPreferences(null), DEFAULT_NAVIGATION_PREFERENCES);
  assert.deepEqual(parseNavigationPreferences({ version: 1, favorites: 'mail', recent: null, openGroups: true, groupOrder: {}, collapsed: 'true' }), DEFAULT_NAVIGATION_PREFERENCES);
});

test('saved preferences reject unknown IDs, deduplicate, cap shortcuts, and preserve explicit empty favorites', () => {
  const saved = {
    version: 1,
    favorites: ['mail', 'mail', null, '/admin/unknown', ...ids(NAVIGATION_ITEMS)],
    recent: ['tickets', 'tickets', 7, ...ids(NAVIGATION_ITEMS)],
    openGroups: ['onderweg', 'onderweg', 'fake', 'documenten', null],
    groupOrder: ['onderweg', 'fake', 'onderweg', 'websites'],
    collapsed: true,
  };
  const original = JSON.stringify(saved);
  const parsed = parseNavigationPreferences(original);
  assert.equal(parsed.favorites.length, 6);
  assert.equal(parsed.recent.length, 4);
  assert.equal(parsed.favorites[0], 'mail');
  assert.equal(parsed.recent[0], 'tickets');
  assert.equal(new Set(parsed.favorites).size, 6);
  assert.equal(new Set(parsed.recent).size, 4);
  assert.deepEqual(parsed.openGroups, ['onderweg', 'documenten']);
  assert.deepEqual(parsed.groupOrder, ['onderweg', 'websites', 'administratie', 'klanten', 'documenten']);
  assert.equal(parsed.collapsed, true);
  assert.equal(JSON.stringify(saved), original, 'parsing must not mutate supplied data');
  assert.deepEqual(parseNavigationPreferences({ version: 1, favorites: [], recent: [], openGroups: [], groupOrder: [] }).favorites, []);
  assert.deepEqual(parseNavigationPreferences({ version: 1, groupOrder: [] }).groupOrder, groupOrder);
});

test('reordering moves both directions without losing groups or mutating previous preferences', () => {
  const original = [...groupOrder];
  assert.deepEqual(moveNavigationGroup(original, 'administratie', 'onderweg'), ['klanten', 'documenten', 'websites', 'onderweg', 'administratie']);
  assert.deepEqual(moveNavigationGroup(original, 'onderweg', 'klanten'), ['administratie', 'onderweg', 'klanten', 'documenten', 'websites']);
  assert.deepEqual(moveNavigationGroup(original, 'unknown', 'klanten'), original);
  assert.deepEqual(moveNavigationGroup(original, 'klanten', 'unknown'), original);
  assert.deepEqual(moveNavigationGroup(original, 'klanten', 'klanten'), original);
  assert.deepEqual(original, groupOrder);
  const repaired = moveNavigationGroup(['onderweg', 'onderweg', 'fake'], 'onderweg', 'administratie');
  assert.equal(repaired.length, groupOrder.length);
  assert.deepEqual([...repaired].sort(), [...groupOrder].sort());
});

test('preference storage keys are distinct for each authenticated account', () => {
  assert.notEqual(getNavigationStorageKey('user-a'), getNavigationStorageKey('user-b'));
  assert.equal(getNavigationStorageKey('user-a'), getNavigationStorageKey('user-a'));
  assert.notEqual(getNavigationStorageKey('user:a'), getNavigationStorageKey('user%3Aa'));
});
