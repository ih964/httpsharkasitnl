import { useEffect, useRef, useState } from "react";
import { NavLink } from "@/components/NavLink";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import type { AdminNavigationState } from "@/hooks/use-admin-navigation";
import { cn } from "@/lib/utils";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarMenu,
  SidebarMenuButton, SidebarMenuItem, useSidebar,
} from "@/components/ui/sidebar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ArrowDown, ArrowUp, Clapperboard, Calculator, Car, Check, ChevronDown, Clock, FilePenLine,
  FileText, FolderOpen, Fuel, Globe, GripVertical, History, KeyRound, LayoutDashboard,
  LifeBuoy, LogOut, Mail, PanelLeftClose, PanelLeftOpen, Presentation, ReceiptText,
  RotateCcw, Search, Settings, SlidersHorizontal, Star, UserCog, Users, Wallet, X,
  type LucideIcon,
} from "lucide-react";
import {
  filterNavigation, getActiveNavigationItem, getVisibleNavigation, moveNavigationGroup,
  NAVIGATION_GROUPS, type NavigationItem,
} from "./admin-navigation";

const itemIcons: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard, documents: FolderOpen, word_editor: FilePenLine,
  ai_clips: Clapperboard, pdf_editor: FilePenLine, demos: Presentation, invoices: FileText, quotes: FilePenLine,
  factuur_maker: ReceiptText, customers: Users, tickets: LifeBuoy, mail: Mail,
  domains: Globe, time_entries: Clock, passwords: KeyRound, tankprijzen: Fuel,
  parkeren: Car, btw_overzicht: Calculator, users: UserCog, settings: Settings,
};

const groupIcons: Record<string, LucideIcon> = {
  administratie: Wallet, klanten: Users, documenten: FolderOpen, websites: Globe, onderweg: Car,
};

const AdminSidebar = ({ preferences, updatePreferences, resetPreferences, canPersist }: AdminNavigationState) => {
  const { state, isMobile, setOpen, setOpenMobile } = useSidebar();
  const collapsed = !isMobile && state === "collapsed";
  const { signOut, isAdmin, canAccess, user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const searchRef = useRef<HTMLInputElement>(null);
  const focusSearch = useRef(false);
  const [query, setQuery] = useState("");
  const [customizing, setCustomizing] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const [draggedGroup, setDraggedGroup] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [notice, setNotice] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);

  const visibleItems = getVisibleNavigation(isAdmin, canAccess);
  const activeItem = getActiveNavigationItem(visibleItems, location.pathname);
  const activeId = activeItem?.id;
  const activeGroup = activeItem?.group;
  const favorites = preferences.favorites.flatMap((id) => visibleItems.find((item) => item.id === id) ?? []);
  const recent = preferences.recent.flatMap((id) => visibleItems.find((item) => item.id === id && item.id !== activeId) ?? []);
  const groups = preferences.groupOrder.flatMap((id) => {
    const group = NAVIGATION_GROUPS.find((item) => item.id === id);
    const items = visibleItems.filter((item) => item.group === id);
    return group && items.length ? [{ ...group, items }] : [];
  });
  const searching = query.trim().length > 0;
  const results = filterNavigation(visibleItems, query);

  useEffect(() => {
    if (!activeId) return;
    updatePreferences((current) => ({
      ...current,
      recent: [activeId, ...current.recent.filter((id) => id !== activeId)].slice(0, 4),
      openGroups: NAVIGATION_GROUPS.some((group) => group.id === activeGroup) && !current.openGroups.includes(activeGroup)
        ? [...current.openGroups, activeGroup] : current.openGroups,
    }));
    // A route change opens its group; manually closing the current group stays possible.
  }, [activeId, activeGroup, updatePreferences]);

  useEffect(() => {
    setQuery("");
    setCustomizing(false);
    setRecentOpen(false);
    setAnnouncement("");
    setNotice("");
  }, [user?.id]);

  useEffect(() => {
    if (collapsed) {
      setQuery("");
      setCustomizing(false);
    }
  }, [collapsed]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], [role='textbox']")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        focusSearch.current = true;
        setOpen(true);
        if (isMobile) setOpenMobile(true);
        requestAnimationFrame(() => searchRef.current?.focus());
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [isMobile, setOpen, setOpenMobile]);

  const showSearch = () => {
    focusSearch.current = true;
    setOpen(true);
  };

  const finishNavigation = () => {
    setQuery("");
    setNotice("");
    setCustomizing(false);
    if (isMobile) setOpenMobile(false);
  };

  const toggleFavorite = (item: NavigationItem) => {
    setNotice("");
    const pinned = favorites.some((favorite) => favorite.id === item.id);
    if (!pinned && favorites.length >= 6) {
      setNotice("Je kunt maximaal zes favorieten vastzetten. Maak eerst een favoriet los.");
      return;
    }
    updatePreferences((current) => ({
      ...current,
      favorites: pinned ? favorites.filter((favorite) => favorite.id !== item.id).map((favorite) => favorite.id)
        : [...favorites.map((favorite) => favorite.id), item.id],
    }));
    setAnnouncement(`${item.title} ${pinned ? "losgemaakt" : "vastgezet bij favorieten"}.`);
  };

  const renderLink = (item: NavigationItem, pinnable = true) => {
    const Icon = itemIcons[item.id] ?? FileText;
    const pinned = favorites.some((favorite) => favorite.id === item.id);
    const isActive = item.id === activeId;
    return (
      <SidebarMenuItem key={item.id} className="group/nav-row flex min-w-0 items-center gap-1">
        <SidebarMenuButton
          asChild tooltip={item.title} isActive={isActive}
          className={cn("h-10 min-w-0 flex-1 gap-2.5 rounded-lg text-sidebar-foreground/75 transition-colors hover:text-sidebar-foreground", isActive && "bg-primary/15 text-sky-400 ring-1 ring-inset ring-primary/20 hover:bg-primary/20 hover:text-sky-400")}
        >
          <NavLink to={item.url} target={item.id === "ai_clips" ? "_blank" : undefined} rel={item.id === "ai_clips" ? "noopener noreferrer" : undefined} end={item.url === "/admin"} aria-label={item.title} onClick={finishNavigation}>
            <Icon className="h-4 w-4" aria-hidden="true" />
            {!collapsed && <span>{item.title}{item.id === "ai_clips" && <span aria-hidden="true"> ↗</span>}</span>}
          </NavLink>
        </SidebarMenuButton>
        {!collapsed && pinnable && (
          <button
            type="button" aria-label={`${item.title} ${pinned ? "losmaken" : "vastzetten"}`}
            title={pinned ? "Losmaken uit favorieten" : "Vastzetten bij favorieten"}
            aria-pressed={pinned} onClick={() => toggleFavorite(item)}
            className={cn("flex h-9 w-8 shrink-0 items-center justify-center rounded-md outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring", pinned ? "text-amber-400" : "text-muted-foreground/70 md:opacity-0 md:group-hover/nav-row:opacity-100 md:group-focus-within/nav-row:opacity-100")}
          >
            <Star className={cn("h-3.5 w-3.5", pinned && "fill-current")} aria-hidden="true" />
          </button>
        )}
      </SidebarMenuItem>
    );
  };

  const toggleGroup = (groupId: string) => {
    if (collapsed) {
      setOpen(true);
      updatePreferences((current) => ({ ...current, openGroups: [...new Set([...current.openGroups, groupId])] }));
      return;
    }
    updatePreferences((current) => ({ ...current, openGroups: current.openGroups.includes(groupId)
      ? current.openGroups.filter((id) => id !== groupId) : [...current.openGroups, groupId] }));
  };

  const reorderGroup = (from: string, to: string) => {
    updatePreferences((current) => ({ ...current, groupOrder: moveNavigationGroup(current.groupOrder, from, to) }));
    const title = NAVIGATION_GROUPS.find((group) => group.id === from)?.title;
    setAnnouncement(`${title} verplaatst.`);
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await signOut();
      navigate("/admin/login", { replace: true });
    } catch {
      setNotice("Uitloggen is niet gelukt. Probeer het opnieuw.");
      setOpen(true);
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <Sidebar collapsible="icon" className="border-r border-sidebar-border" aria-label="Harkas Admin menu">
      <SidebarHeader className={cn("shrink-0 gap-4 border-b border-sidebar-border p-4", collapsed && "items-center px-2")}>
        <div className="flex w-full min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary font-heading text-lg font-bold text-primary-foreground shadow-sm" aria-hidden="true">H</div>
          {!collapsed && <div className="min-w-0 flex-1"><p className="truncate font-heading text-base font-semibold leading-5">Harkas Admin</p><p className="text-[11px] text-muted-foreground">Jouw werkruimte</p></div>}
          {isMobile && <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label="Menu sluiten" onClick={() => setOpenMobile(false)}><X className="h-4 w-4" /></Button>}
        </div>
        {collapsed ? (
          <SidebarMenuButton tooltip="Zoeken in menu" aria-label="Zoeken in menu" onClick={showSearch}><Search aria-hidden="true" /></SidebarMenuButton>
        ) : (
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              ref={(input) => { searchRef.current = input; if (input && focusSearch.current) { input.focus(); focusSearch.current = false; } }}
              value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Zoeken in menu" placeholder="Zoek een onderdeel…"
              className="h-10 rounded-lg border-sidebar-border bg-background/50 pl-9 pr-9 text-sm shadow-none"
              onKeyDown={(event) => {
                if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); setQuery(""); }
                if (event.key === "Enter" && results.length === 1 && searching) { event.preventDefault(); navigate(results[0].url); finishNavigation(); }
              }}
            />
            {query && <button type="button" aria-label="Zoekopdracht wissen" className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { setQuery(""); searchRef.current?.focus(); }}><X className="h-3.5 w-3.5" /></button>}
          </div>
        )}
      </SidebarHeader>

      <SidebarContent className="gap-0 px-3 py-3 group-data-[collapsible=icon]:overflow-auto group-data-[collapsible=icon]:px-2">
        {notice && !collapsed && <div role="status" className="mb-3 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs leading-5 text-amber-200">{notice}</div>}
        <nav aria-label="Hoofdnavigatie" className="flex min-h-0 flex-col gap-5">
          {searching ? (
            <section aria-label="Zoekresultaten">
              <p role="status" className="mb-2 px-2 text-xs text-muted-foreground">{results.length} {results.length === 1 ? "onderdeel" : "onderdelen"} gevonden</p>
              <SidebarMenu>{results.map((item) => renderLink(item, item.group !== "start" && item.group !== "beheer"))}</SidebarMenu>
              {!results.length && <div className="rounded-lg border border-dashed border-sidebar-border px-3 py-5 text-sm text-muted-foreground">Geen onderdelen gevonden. Probeer bijvoorbeeld ‘factuur’, ‘mail’ of ‘kluis’.</div>}
            </section>
          ) : (
            <>
              <SidebarMenu>{visibleItems.filter((item) => item.group === "start").map((item) => renderLink(item, false))}</SidebarMenu>
              <section aria-label="Favorieten">
                {!collapsed && <div className="mb-2 flex items-center gap-2 px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"><Star className="h-3 w-3" aria-hidden="true" />Favorieten</div>}
                <SidebarMenu>{favorites.map((item) => renderLink(item))}</SidebarMenu>
                {!collapsed && !favorites.length && <p className="px-2 text-xs leading-5 text-muted-foreground">Klik op de ster naast een onderdeel om het hier vast te zetten.</p>}
              </section>
              <section aria-label="Onderdelen" className="space-y-1">
                {!collapsed && <div className="mb-2 flex items-center justify-between px-2"><span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Werkruimte</span><button type="button" aria-label={customizing ? "Menu aanpassen afronden" : "Menu aanpassen"} aria-pressed={customizing} title={customizing ? "Klaar" : "Menu aanpassen"} onClick={() => setCustomizing(!customizing)} className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">{customizing ? <Check className="h-3.5 w-3.5" /> : <SlidersHorizontal className="h-3.5 w-3.5" />}</button></div>}
                {customizing && !collapsed && <p className="mb-3 px-2 text-xs leading-5 text-muted-foreground">Versleep de groepen of gebruik de pijlen.</p>}
                {groups.map((group, index) => {
                  const Icon = groupIcons[group.id] ?? FolderOpen;
                  const isOpen = !collapsed && !customizing && preferences.openGroups.includes(group.id);
                  return (
                    <Collapsible
                      key={group.id} open={isOpen} onOpenChange={() => toggleGroup(group.id)}
                      className={cn("rounded-lg", draggedGroup === group.id && "opacity-50")}
                      data-navigation-group={group.id}
                      draggable={customizing && !isMobile}
                      onDragStart={(event) => { if (!customizing) return; setDraggedGroup(group.id); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", group.id); }}
                      onDragOver={(event) => { if (customizing && draggedGroup) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } }}
                      onDrop={(event) => { event.preventDefault(); if (customizing && draggedGroup && draggedGroup !== group.id) reorderGroup(draggedGroup, group.id); setDraggedGroup(null); }}
                      onDragEnd={() => setDraggedGroup(null)}
                    >
                      <div className="flex items-center gap-1">
                        <CollapsibleTrigger asChild>
                          <SidebarMenuButton tooltip={group.title} aria-label={group.title} isActive={activeGroup === group.id} disabled={customizing}
                            className={cn("h-11 min-w-0 flex-1 gap-2.5 rounded-lg font-medium", activeGroup === group.id && "text-sky-400", customizing && "disabled:opacity-100")}>
                            {customizing && !collapsed ? <GripVertical className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : <Icon className="h-4 w-4" aria-hidden="true" />}
                            {!collapsed && <><span className="flex-1 truncate">{group.title}</span>{!customizing && <ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform", isOpen && "rotate-180")} aria-hidden="true" />}</>}
                          </SidebarMenuButton>
                        </CollapsibleTrigger>
                        {customizing && !collapsed && <div className="flex shrink-0"><Button size="icon" variant="ghost" className="h-8 w-7" aria-label={`${group.title} omhoog`} disabled={index === 0} onClick={() => reorderGroup(group.id, groups[index - 1].id)}><ArrowUp className="h-3.5 w-3.5" /></Button><Button size="icon" variant="ghost" className="h-8 w-7" aria-label={`${group.title} omlaag`} disabled={index === groups.length - 1} onClick={() => reorderGroup(group.id, groups[index + 1].id)}><ArrowDown className="h-3.5 w-3.5" /></Button></div>}
                      </div>
                      <CollapsibleContent className="pb-2 pt-1">
                        <div className="ml-4 border-l border-sidebar-border pl-2"><SidebarMenu>{group.items.map((item) => renderLink(item))}</SidebarMenu></div>
                      </CollapsibleContent>
                    </Collapsible>
                  );
                })}
                {customizing && !collapsed && <Button variant="ghost" size="sm" className="mt-3 w-full justify-start gap-2 text-xs text-muted-foreground" onClick={() => { resetPreferences(); setCustomizing(false); setNotice(""); setAnnouncement("De standaardindeling is hersteld."); }}><RotateCcw className="h-3.5 w-3.5" />Standaard herstellen</Button>}
              </section>
              {!collapsed && recent.length > 0 && <Collapsible open={recentOpen} onOpenChange={setRecentOpen}>
                <CollapsibleTrigger className="flex h-9 w-full items-center gap-2 rounded-lg px-2 text-xs text-muted-foreground hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring"><History className="h-3.5 w-3.5" aria-hidden="true" /><span className="flex-1 text-left">Recent bezocht</span><ChevronDown className={cn("h-3 w-3 transition-transform", recentOpen && "rotate-180")} aria-hidden="true" /></CollapsibleTrigger>
                <CollapsibleContent><SidebarMenu>{recent.map((item) => renderLink(item, false))}</SidebarMenu></CollapsibleContent>
              </Collapsible>}
            </>
          )}
        </nav>
      </SidebarContent>

      <SidebarFooter className={cn("shrink-0 gap-2 border-t border-sidebar-border px-3 py-3", collapsed && "px-2")}>
        {!collapsed && visibleItems.some((item) => item.group === "beheer") && <p className="px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Beheer</p>}
        <SidebarMenu>{visibleItems.filter((item) => item.group === "beheer").map((item) => renderLink(item, false))}</SidebarMenu>
        <div className={cn("flex items-center gap-1 border-t border-sidebar-border pt-2", collapsed && "flex-col")}>
          <SidebarMenuButton tooltip="Uitloggen" aria-label="Uitloggen" disabled={loggingOut} onClick={handleLogout} className="h-9 flex-1 text-muted-foreground hover:text-destructive"><LogOut aria-hidden="true" />{!collapsed && <span>{loggingOut ? "Uitloggen…" : "Uitloggen"}</span>}</SidebarMenuButton>
          {!isMobile && <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground" aria-label={collapsed ? "Menu uitklappen" : "Menu inklappen"} title={collapsed ? "Menu uitklappen" : "Menu inklappen"} onClick={() => setOpen(collapsed)}>{collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}</Button>}
        </div>
        {!canPersist && !collapsed && <p role="status" className="px-2 text-xs text-muted-foreground">Menuvoorkeuren zijn alleen voor deze sessie beschikbaar.</p>}
      </SidebarFooter>
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
    </Sidebar>
  );
};

export default AdminSidebar;
