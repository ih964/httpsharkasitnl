import type { CSSProperties } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { SidebarProvider, SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { useAuth } from "@/contexts/AuthContext";
import { useAdminNavigationPreferences } from "@/hooks/use-admin-navigation";
import { getActiveNavigationItem, getVisibleNavigation, NAVIGATION_GROUPS } from "./admin-navigation";
import { ChevronRight } from "lucide-react";
import AdminSidebar from "./AdminSidebar";

const AdminMenuTrigger = () => {
  const { isMobile, open } = useSidebar();
  return <SidebarTrigger aria-label={isMobile ? "Menu openen" : open ? "Menu inklappen" : "Menu uitklappen"} className="mr-3 h-9 w-9 shrink-0" />;
};

const AdminLayout = () => {
  const location = useLocation();
  const { isAdmin, canAccess, user } = useAuth();
  const navigation = useAdminNavigationPreferences(user?.id);
  const activeItem = getActiveNavigationItem(getVisibleNavigation(isAdmin, canAccess), location.pathname);
  const activeGroup = NAVIGATION_GROUPS.find((group) => group.id === activeItem?.group);
  const isMapTool = location.pathname === "/admin/tankprijzen" || location.pathname === "/admin/parkeren";

  return (
    <SidebarProvider
      open={!navigation.preferences.collapsed}
      onOpenChange={(open) => navigation.updatePreferences({ collapsed: !open })}
      style={{ "--sidebar-width": "17.5rem", "--sidebar-width-icon": "3.5rem" } as CSSProperties}
    >
      <div className="min-h-screen flex w-full bg-background">
        <AdminSidebar {...navigation} />
        <div className="flex-1 flex flex-col min-w-0">
          <header className="flex h-14 shrink-0 items-center gap-1 border-b border-border px-3 sm:px-5">
            <AdminMenuTrigger />
            <div className="flex min-w-0 items-center gap-2 text-sm" aria-label="Huidige pagina">
              {activeGroup && <><span className="hidden truncate text-muted-foreground sm:inline">{activeGroup.title}</span><ChevronRight className="hidden h-3.5 w-3.5 shrink-0 text-muted-foreground sm:inline" aria-hidden="true" /></>}
              <span className="truncate font-medium">{activeItem?.title ?? (isAdmin ? "Harkas Admin" : "Harkas IT Tools")}</span>
            </div>
          </header>
          <main className={isMapTool ? "flex-1 min-h-0 overflow-hidden" : "flex-1 p-4 sm:p-6 overflow-auto"}>
            <Outlet />
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
};

export default AdminLayout;
