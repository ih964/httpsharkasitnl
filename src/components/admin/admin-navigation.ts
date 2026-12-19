import type { ModuleKey } from "@/contexts/AuthContext";

export type NavigationItem = {
  id: string;
  title: string;
  url: string;
  group: string;
  module?: ModuleKey;
  adminOnly?: boolean;
  keywords?: string[];
};

export type NavigationGroup = {
  id: string;
  title: string;
};

export const NAVIGATION_GROUPS: readonly NavigationGroup[] = [
  { id: "administratie", title: "Administratie" },
  { id: "klanten", title: "Klanten & support" },
  { id: "documenten", title: "Documenten" },
  { id: "websites", title: "Websites & IT" },
  { id: "onderweg", title: "Onderweg" },
];

export const NAVIGATION_ITEMS: readonly NavigationItem[] = [
  { id: "dashboard", title: "Dashboard", url: "/admin", group: "start", module: "dashboard", keywords: ["home", "start", "overzicht"] },
  { id: "invoices", title: "Facturen", url: "/admin/invoices", group: "administratie", module: "invoices", keywords: ["factuur", "betalingen"] },
  { id: "factuur_maker", title: "Factuur Maker", url: "/admin/factuur-maker", group: "administratie", module: "factuur_maker", keywords: ["factuur maken", "nieuwe factuur"] },
  { id: "btw_overzicht", title: "BTW overzicht", url: "/admin/btw-overzicht", group: "administratie", module: "btw_overzicht", keywords: ["belasting", "aangifte", "omzetbelasting"] },
  { id: "time_entries", title: "Uren", url: "/admin/uren", group: "administratie", module: "time_entries", keywords: ["urenregistratie", "tijd", "registreren"] },
  { id: "customers", title: "Klanten", url: "/admin/customers", group: "klanten", module: "customers", keywords: ["klant", "contactpersonen", "relaties"] },
  { id: "quotes", title: "Offertes", url: "/admin/offertes", group: "klanten", module: "quotes", keywords: ["offerte", "prijsopgave", "aanbieding"] },
  { id: "tickets", title: "Supporttickets", url: "/admin/tickets", group: "klanten", module: "tickets", keywords: ["servicedesk", "helpdesk", "meldingen", "ticket"] },
  { id: "documents", title: "Documenten", url: "/admin/documenten", group: "documenten", adminOnly: true, keywords: ["bestanden", "mappen", "opslag", "upload"] },
  { id: "word_editor", title: "Word-editor", url: "/admin/word-editor", group: "documenten", adminOnly: true, keywords: ["docx", "tekst", "bewerken"] },
  { id: "pdf_editor", title: "PDF-editor", url: "/admin/pdf-editor", group: "documenten", adminOnly: true, keywords: ["pdf", "tekst", "bewerken", "ocr"] },
  { id: "mail", title: "Mail & Hosting", url: "/admin/snelle-toegang", group: "websites", adminOnly: true, keywords: ["mailbox", "mailboxen", "e-mail", "email", "plesk", "cloud86", "snelle toegang"] },
  { id: "domains", title: "Domeinen", url: "/admin/domeinen", group: "websites", module: "domains", keywords: ["domein", "domeinnaam", "domeinnamen", "dns"] },
  { id: "passwords", title: "Wachtwoorden", url: "/admin/wachtwoorden", group: "websites", module: "passwords", keywords: ["wachtwoord", "kluis", "inloggen", "beveiliging", "logins"] },
  { id: "ai_clips", title: "AI Clips", url: "/admin/ai-clips", group: "websites", adminOnly: true, keywords: ["atlas", "video", "montage", "campagnes", "3500"] },
  { id: "demos", title: "Demo’s", url: "/admin/demos", group: "websites", adminOnly: true, keywords: ["demo", "voorbeelden", "presentaties"] },
  { id: "tankprijzen", title: "Tankprijzen", url: "/admin/tankprijzen", group: "onderweg", module: "tankprijzen", keywords: ["tanken", "brandstof", "benzine", "diesel"] },
  { id: "parkeren", title: "Parkeren", url: "/admin/parkeren", group: "onderweg", module: "parkeren", keywords: ["parkeerplaats", "parkeergarage", "auto"] },
  { id: "users", title: "Gebruikers", url: "/admin/gebruikers", group: "beheer", adminOnly: true, keywords: ["accounts", "rollen", "rechten", "toegang"] },
  { id: "settings", title: "Instellingen", url: "/admin/settings", group: "beheer", module: "settings", keywords: ["configuratie", "bedrijfsgegevens"] },
];

/** Use this permitted list for categories, search, favorites and recent pages. */
export const getVisibleNavigation = (
  isAdmin: boolean,
  canAccess: (module: ModuleKey) => boolean,
): NavigationItem[] => NAVIGATION_ITEMS.filter((item) => {
  if (isAdmin) return true;
  if (item.adminOnly || !item.module) return false;
  return canAccess(item.module);
});

const normalizePath = (path: string): string =>
  path.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";

/** Match descendants at a path boundary, but never treat /admin as a prefix. */
export const getActiveNavigationItem = (
  items: readonly NavigationItem[],
  pathname: string,
): NavigationItem | undefined => {
  const path = normalizePath(pathname);
  let active: NavigationItem | undefined;

  for (const item of items) {
    const itemPath = normalizePath(item.url);
    const matches = path === itemPath ||
      (itemPath !== "/admin" && path.startsWith(`${itemPath}/`));
    if (matches && (!active || item.url.length > active.url.length)) active = item;
  }

  return active;
};

const normalizeSearch = (value: string): string => value
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLocaleLowerCase("nl")
  .replace(/[^a-z0-9]+/g, " ")
  .trim();

export const filterNavigation = (
  items: readonly NavigationItem[],
  query: string,
): NavigationItem[] => {
  const terms = normalizeSearch(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [...items];

  return items.filter((item) => {
    const groupTitle = NAVIGATION_GROUPS.find((group) => group.id === item.group)?.title ?? item.group;
    const searchable = normalizeSearch([item.title, item.id, groupTitle, ...(item.keywords ?? [])].join(" "));
    return terms.every((term) => searchable.includes(term));
  });
};

export type NavigationPreferences = {
  version: 1;
  favorites: string[];
  recent: string[];
  openGroups: string[];
  groupOrder: string[];
  collapsed: boolean;
};

const itemIds = new Set(NAVIGATION_ITEMS.map((item) => item.id));
const groupIds = new Set(NAVIGATION_GROUPS.map((group) => group.id));

export const DEFAULT_NAVIGATION_PREFERENCES: NavigationPreferences = {
  version: 1,
  favorites: ["mail", "passwords", "tickets"],
  recent: [],
  openGroups: [],
  groupOrder: NAVIGATION_GROUPS.map((group) => group.id),
  collapsed: false,
};

const uniqueKnownIds = (value: unknown[], allowed: Set<string>, limit: number): string[] => {
  const result: string[] = [];
  for (const id of value) {
    if (typeof id !== "string" || !allowed.has(id) || result.includes(id)) continue;
    result.push(id);
    if (result.length >= limit) break;
  }
  return result;
};

const completeGroupOrder = (order: unknown[]): string[] => {
  const known = uniqueKnownIds(order, groupIds, groupIds.size);
  return [...known, ...NAVIGATION_GROUPS.map((group) => group.id).filter((id) => !known.includes(id))];
};

const defaultPreferences = (): NavigationPreferences => ({
  ...DEFAULT_NAVIGATION_PREFERENCES,
  favorites: [...DEFAULT_NAVIGATION_PREFERENCES.favorites],
  recent: [],
  openGroups: [],
  groupOrder: [...DEFAULT_NAVIGATION_PREFERENCES.groupOrder],
});

/** Invalid or unsupported saved data never removes navigation destinations. */
export const parseNavigationPreferences = (value: unknown): NavigationPreferences => {
  let input = value;
  if (typeof input === "string") {
    try {
      input = JSON.parse(input);
    } catch {
      return defaultPreferences();
    }
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return defaultPreferences();

  const saved = input as Record<string, unknown>;
  if (saved.version !== 1) return defaultPreferences();

  return {
    version: 1,
    favorites: Array.isArray(saved.favorites)
      ? uniqueKnownIds(saved.favorites, itemIds, 6)
      : [...DEFAULT_NAVIGATION_PREFERENCES.favorites],
    recent: Array.isArray(saved.recent) ? uniqueKnownIds(saved.recent, itemIds, 4) : [],
    openGroups: Array.isArray(saved.openGroups) ? uniqueKnownIds(saved.openGroups, groupIds, groupIds.size) : [],
    groupOrder: completeGroupOrder(Array.isArray(saved.groupOrder) ? saved.groupOrder : []),
    collapsed: typeof saved.collapsed === "boolean" ? saved.collapsed : false,
  };
};

export const getNavigationStorageKey = (userId: string): string =>
  `harkas-admin:navigation:v1:${encodeURIComponent(userId)}`;

/** Move to the target's index, retaining every known group exactly once. */
export const moveNavigationGroup = (order: string[], from: string, to: string): string[] => {
  const next = completeGroupOrder(order);
  const fromIndex = next.indexOf(from);
  const toIndex = next.indexOf(to);
  if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return next;
  next.splice(fromIndex, 1);
  next.splice(toIndex, 0, from);
  return next;
};
