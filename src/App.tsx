import { lazy, Suspense } from 'react';
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import Index from "./pages/Index";
import ITQuickScan from "./pages/ITQuickScan";
import NotFound from "./pages/NotFound";
import Branding from "./pages/services/Branding";
import Websites from "./pages/services/Websites";
import Marketing from "./pages/services/Marketing";
import SEO from "./pages/services/SEO";
import SocialMedia from "./pages/services/SocialMedia";
import Support from "./pages/services/Support";
import NationalLanding from "./pages/services/NationalLanding";
import InstallationFieldServices from "./pages/services/InstallationFieldServices";
import CareTechnology from "./pages/services/CareTechnology";
import Cybersecurity from "./pages/services/Cybersecurity";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import Terms from "./pages/Terms";
import Factuurgegevens from "./pages/Factuurgegevens";
import About from "./pages/About";
import AdminLogin from "./pages/admin/AdminLogin";
import AdminHome from "./pages/admin/AdminHome";
import AdminUsers from "./pages/admin/AdminUsers";
import AdminCustomers from "./pages/admin/AdminCustomers";
import AdminInvoicesWithStatus from "./pages/admin/AdminInvoicesWithStatus";
import AdminQuotes from "./pages/admin/AdminQuotes";
import InvoiceMakerForceLeftRight from "./pages/admin/InvoiceMakerForceLeftRight";
import "./pages/admin/invoice-maker-preview.css";
import AdminBtwOverzicht from "./pages/admin/AdminBtwOverzicht";
import AdminSettings from "./pages/admin/AdminSettings";
import AdminDomains from "./pages/admin/AdminDomains";
import AdminTimeEntriesWithPeriod from "./pages/admin/AdminTimeEntriesWithPeriod";
import AdminPasswords from "./pages/admin/AdminPasswords";
import AdminPasswordExtension from "./pages/admin/AdminPasswordExtension";
import AdminFuelPrices from "./pages/admin/AdminFuelPrices";
import AdminParking from "./pages/admin/AdminParking";
import AdminTickets from "./pages/admin/AdminTickets";
import AdminQuickAccess from "./pages/admin/AdminQuickAccess";
import SupportPortal from "./pages/SupportPortal";
import AdminLayout from "./components/admin/AdminLayout";
import ProtectedRoute from "./components/admin/ProtectedRoute";
import ModuleRoute from "./components/admin/ModuleRoute";

const HarkasOne = lazy(() => import('./pages/one/HarkasOne'));
const AdminDocuments = lazy(() => import('./pages/admin/AdminDocuments'));
const AdminWordEditor = lazy(() => import('./pages/admin/AdminWordEditor'));
const AdminClips = lazy(() => import('./pages/admin/AdminClipsStart'));
const AdminPdfEditor = lazy(() => import('./pages/admin/AdminPdfEditor'));

const AdminDemos = lazy(() => import('./pages/admin/AdminDemos'));

const InstallationWebsite = lazy(() => import('./pages/demo/InstallationDemo'));
const InstallationDemoLayout = lazy(() => import('./pages/demo/InstallationDemo').then(m => ({ default: m.InstallationDemoLayout })));
const InstallationRequest = lazy(() => import('./pages/demo/InstallationRequest'));
const InstallationDashboard = lazy(() => import('./pages/demo/InstallationDashboard'));

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/demo/installatiebedrijf" element={<Suspense fallback={<div role="status" style={{ padding: 40, background: '#f5f6f7', color: '#102a43', minHeight: '100vh' }}>Demo laden…</div>}><InstallationDemoLayout /></Suspense>}>
              <Route index element={<InstallationWebsite />} />
              <Route path="aanvragen" element={<InstallationRequest />} />
              <Route path="dashboard" element={<InstallationDashboard />} />
            </Route>
            <Route path="/it-check" element={<ITQuickScan />} />
            <Route path="/over-ons" element={<About />} />
            <Route path="/diensten/branding" element={<Branding />} />
            <Route path="/diensten/websites" element={<Websites />} />
            <Route path="/diensten/automatisering" element={<Marketing />} />
            <Route path="/diensten/marketing" element={<Navigate to="/diensten/automatisering" replace />} />
            <Route path="/diensten/seo" element={<SEO />} />
            <Route path="/diensten/social-media" element={<SocialMedia />} />
            <Route path="/diensten/support" element={<Support />} />
            <Route path="/diensten/installatie-field-services" element={<InstallationFieldServices />} />
            <Route path="/diensten/zorgtechnologie" element={<CareTechnology />} />
            <Route path="/diensten/cybersecurity" element={<Cybersecurity />} />
            <Route path="/diensten/it-beheer" element={<NationalLanding />} />
            <Route path="/diensten/microsoft-365-beheer" element={<NationalLanding />} />
            <Route path="/diensten/werkplekbeheer" element={<NationalLanding />} />
            <Route path="/diensten/remote-support" element={<NationalLanding />} />
            <Route path="/diensten/it-support-mkb" element={<NationalLanding />} />
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/voorwaarden" element={<Terms />} />
            <Route path="/factuurgegevens" element={<Factuurgegevens />} />
            <Route path="/support" element={<SupportPortal />} />
            <Route path="/admin/login" element={<AdminLogin />} />
            <Route path="/admin/password-extension" element={<AdminPasswordExtension />} />
            <Route path="/admin/one/*" element={<Suspense fallback={<div role="status" className="p-6">Harkas One laden…</div>}><HarkasOne /></Suspense>} />
              <Route path="/admin/ai-clips" element={<ProtectedRoute><ModuleRoute adminOnly><Suspense fallback={<div role="status" className="p-6">AI Clips laden…</div>}><AdminClips /></Suspense></ModuleRoute></ProtectedRoute>} />
            <Route path="/admin" element={<ProtectedRoute><AdminLayout /></ProtectedRoute>}>
              <Route index element={<AdminHome />} />
              <Route path="documenten" element={<ModuleRoute adminOnly><Suspense fallback={<div role="status" className="p-6">Documenten laden…</div>}><AdminDocuments /></Suspense></ModuleRoute>} />
              <Route path="word-editor" element={<ModuleRoute adminOnly><Suspense fallback={<div role="status" className="p-6">Word-editor laden…</div>}><AdminWordEditor /></Suspense></ModuleRoute>} />
              <Route path="pdf-editor" element={<ModuleRoute adminOnly><Suspense fallback={<div role="status" className="p-6">PDF-editor laden…</div>}><AdminPdfEditor /></Suspense></ModuleRoute>} />
              <Route path="demos" element={<ModuleRoute adminOnly><Suspense fallback={<div role="status" className="p-6 text-muted-foreground">Demo’s laden…</div>}><AdminDemos /></Suspense></ModuleRoute>} />
              <Route path="invoices" element={<ModuleRoute module="invoices"><AdminInvoicesWithStatus /></ModuleRoute>} />
              <Route path="offertes" element={<ModuleRoute module="quotes"><AdminQuotes /></ModuleRoute>} />
              <Route path="offerte-maker" element={<Navigate to="/admin/offertes" replace />} />
              <Route path="factuur-maker" element={<ModuleRoute module="factuur_maker"><InvoiceMakerForceLeftRight /></ModuleRoute>} />
              <Route path="customers" element={<ModuleRoute module="customers"><AdminCustomers /></ModuleRoute>} />
              <Route path="tickets" element={<ModuleRoute module="tickets"><AdminTickets /></ModuleRoute>} />
              <Route path="snelle-toegang" element={<ModuleRoute adminOnly><AdminQuickAccess /></ModuleRoute>} />
              <Route path="btw-overzicht" element={<ModuleRoute module="btw_overzicht"><AdminBtwOverzicht /></ModuleRoute>} />
              <Route path="domeinen" element={<ModuleRoute module="domains"><AdminDomains /></ModuleRoute>} />
              <Route path="uren" element={<ModuleRoute module="time_entries"><AdminTimeEntriesWithPeriod /></ModuleRoute>} />
              <Route path="wachtwoorden" element={<ModuleRoute module="passwords"><AdminPasswords /></ModuleRoute>} />
              <Route path="tankprijzen" element={<ModuleRoute module="tankprijzen"><AdminFuelPrices /></ModuleRoute>} />
              <Route path="parkeren" element={<ModuleRoute module="parkeren"><AdminParking /></ModuleRoute>} />
              <Route path="gebruikers" element={<ModuleRoute adminOnly><AdminUsers /></ModuleRoute>} />
              <Route path="settings" element={<ModuleRoute module="settings"><AdminSettings /></ModuleRoute>} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
