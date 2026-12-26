import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { OfflineBanner } from '@/components/common/OfflineBanner';
import { DemoModeBanner } from '@/components/common/DemoModeBanner';
import { MaintenanceGate } from '@/components/common/MaintenanceGate';
import { ThemeProvider } from '@/lib/theme';
import { Toaster } from '@/components/ui/toast';
import { AuthProvider } from '@/lib/auth';
import { PostLoginRedirect } from '@/components/auth/PostLoginRedirect';
import { Seo } from '@/components/common/Seo';
import { appRoutes } from '@/routes/appRoutes';
import '@/i18n';

import { isDbConfigured } from '@/lib/supabase';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      retry: isDbConfigured ? 1 : 0,
      retryDelay: 1000,
    },
  },
});

const ROUTE_META: Record<string, { title: string; description: string }> = {
  '/': { title: 'Mock Ninja — JEE mock tests that tell you what to fix next', description: 'Independent JEE Main and JEE Advanced mock-test and practice platform. Realistic tests, honest scoring, clear weak-topic tracking.' },
  '/about': { title: 'About Mock Ninja', description: 'A JEE practice platform built for honest, data-driven preparation. Secured by ELSxGlobal, technical partner of Mock Ninja.' },
  '/mock-tests': { title: 'Mock Tests — JEE Main & Advanced', description: 'Browse full-length, subject-wise, and chapter mock tests for JEE Main and Advanced.' },
  '/previous-year-papers': { title: 'Previous Year Papers — JEE', description: 'View 42 years of JEE, AIEEE, and IIT-JEE papers on site. Download is available on paid plans.' },
  '/chapters': { title: 'Chapter Practice — JEE PCM', description: 'Practice questions by chapter across Physics, Chemistry, and Mathematics.' },
  '/revision-vault': { title: 'Revision Vault', description: 'Revision notes and formula flashcards for JEE Physics, Chemistry, and Mathematics.' },
  '/pricing': { title: 'Pricing — Mock Ninja', description: 'Free and paid plans for JEE mock-test practice. No hidden charges.' },
  '/faq': { title: 'FAQ — Mock Ninja', description: 'Frequently asked questions about Mock Ninja mock tests, scoring, and subscriptions.' },
  '/contact': { title: 'Contact Mock Ninja', description: 'Get help with your Mock Ninja account, tests, or subscriptions.' },
  '/trust': { title: 'Trust Centre — Mock Ninja', description: 'How Mock Ninja keeps your data safe and your scores honest.' },
  '/privacy': { title: 'Privacy Policy — Mock Ninja', description: 'How Mock Ninja collects, uses, and protects your personal data.' },
  '/terms': { title: 'Terms of Service — Mock Ninja', description: 'The terms and conditions for using Mock Ninja.' },
};

function getRouteMeta(pathname: string): { title: string; description: string; noindex: boolean } {
  // Everything behind sign-in must stay out of search indexes.
  const noindex =
    pathname.startsWith('/dashboard') || pathname.startsWith('/mocks') ||
    pathname.startsWith('/exam') || pathname.startsWith('/results') ||
    pathname.startsWith('/solution') || pathname.startsWith('/rank-predictor') ||
    pathname.startsWith('/admin') || pathname.startsWith('/account') ||
    pathname.startsWith('/settings') || pathname.startsWith('/billing') ||
    pathname.startsWith('/checkout') || pathname.startsWith('/payment') ||
    pathname.startsWith('/subscription') || pathname === '/onboarding' ||
    pathname.startsWith('/leaderboard') || pathname.startsWith('/progress') ||
    pathname.startsWith('/performance') || pathname.startsWith('/mastery') ||
    pathname.startsWith('/study-plan') || pathname.startsWith('/mistake-notebook') ||
    pathname.startsWith('/focus') || pathname.startsWith('/resources') ||
    pathname.startsWith('/bookmarks') || pathname.startsWith('/notifications') ||
    pathname.startsWith('/report-question') || pathname.startsWith('/series') ||
    pathname.startsWith('/test-series') || pathname.startsWith('/analytics') ||
    pathname.startsWith('/dpp') || pathname.startsWith('/reset-password') ||
    pathname.startsWith('/forgot-password') || pathname.startsWith('/verify-email') ||
    pathname.startsWith('/revision-vault/notes') || pathname.startsWith('/revision-vault/flashcards');
  if (ROUTE_META[pathname]) return { ...ROUTE_META[pathname], noindex };
  if (pathname.startsWith('/previous-year-papers/')) return { title: 'Previous Year Paper — Mock Ninja', description: 'View this previous-year paper on Mock Ninja.', noindex: false };
  if (pathname.startsWith('/login')) return { title: 'Sign In — Mock Ninja', description: 'Sign in to your Mock Ninja account.', noindex: true };
  if (pathname.startsWith('/signup')) return { title: 'Sign Up — Mock Ninja', description: 'Create a Mock Ninja account and start practising.', noindex: true };
  return { title: 'Mock Ninja', description: '', noindex };
}

function RouteMetaManager() {
  const { pathname } = useLocation();
  const meta = getRouteMeta(pathname);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [pathname]);

  return <Seo title={meta.title} description={meta.description} path={pathname} noindex={meta.noindex} />;
}

function AppRoutes() {
  return (
    <Routes>
      {appRoutes.map((route) => (
        <Route key={route.path} path={route.path} element={route.element} />
      ))}
    </Routes>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
          <BrowserRouter>
            <PostLoginRedirect />
            <DemoModeBanner />
            <OfflineBanner />
            <RouteMetaManager />
            <MaintenanceGate>
              <AppRoutes />
            </MaintenanceGate>
            <Toaster />
          </BrowserRouter>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
