import { consumeBootMe, type Me } from "@/lib/api";
import Layout from "@/components/Layout";
import { ErrorBoundary } from "@/components/ui";
import { ApproachLights } from "@/components/brand";
import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";

// Overview ships in the entry chunk; Login and every secondary route
// load on demand so signed-in sessions paint fast.
const Overview = lazy(() => import("@/pages/Overview"));
const Login = lazy(() => import("@/pages/Login"));
const Projects = lazy(() => import("@/pages/Projects"));
const DeploymentsPage = lazy(() => import("@/pages/Deployments"));
const ProjectPage = lazy(() => import("@/pages/Project"));
const DeploymentPage = lazy(() => import("@/pages/Deployment"));
const SettingsPage = lazy(() => import("@/pages/Settings"));
const TeamsPage = lazy(() => import("@/pages/Teams"));
const TeamPage = lazy(() => import("@/pages/Team"));
const NotificationsPage = lazy(() => import("@/pages/Notifications"));
const InvitePage = lazy(() => import("@/pages/Invite"));
const NotFound = lazy(() => import("@/pages/NotFound"));
const StatusPage = lazy(() => import("@/pages/Status"));
const ActivityPage = lazy(() => import("@/pages/Activity"));
const UsagePage = lazy(() => import("@/pages/Usage"));
const DocsPage = lazy(() => import("@/pages/Docs"));

const pageFallback = (
  <div className="flex min-h-[50vh] items-center justify-center">
    <ApproachLights count={5} label="Loading" />
  </div>
);

const fullFallback = (
  <div className="flex min-h-screen items-center justify-center">
    <ApproachLights count={7} label="Loading Runway" />
  </div>
);

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    consumeBootMe()
      .then(setMe)
      .catch(() => setMe(null))
      .finally(() => setLoading(false));
  }, []);

  return (
    <BrowserRouter>
      <Routes>
        {/* Public status pages render without auth. */}
        <Route
          path="/status/:slug"
          element={
            <Suspense fallback={pageFallback}>
              <StatusPage />
            </Suspense>
          }
        />
        <Route path="*" element={<Authed me={me} loading={loading} />} />
      </Routes>
    </BrowserRouter>
  );
}

function AuthedShell({ me }: { me: Me }) {
  return (
    <Layout me={me}>
      <ErrorBoundary>
        <Suspense fallback={pageFallback}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
    </Layout>
  );
}

function Authed({ me, loading }: { me: Me | null; loading: boolean }) {
  if (loading) return fullFallback;
  if (!me) {
    return (
      <Suspense fallback={fullFallback}>
        <Login />
      </Suspense>
    );
  }

  return (
    <Routes>
      <Route element={<AuthedShell me={me} />}>
        <Route path="/" element={<Overview />} />
        <Route path="/projects" element={<Projects />} />
        <Route path="/projects/:id" element={<ProjectPage />} />
        <Route path="/deployments" element={<DeploymentsPage />} />
        <Route path="/deployments/:id" element={<DeploymentPage />} />
        <Route path="/teams" element={<TeamsPage />} />
        <Route path="/teams/:id" element={<TeamPage me={me} />} />
        <Route path="/invites/:id" element={<InvitePage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/activity" element={<ActivityPage />} />
        <Route path="/usage" element={<UsagePage />} />
        <Route path="/settings" element={<SettingsPage me={me} />} />
        <Route path="/docs" element={<DocsPage />} />
        <Route path="/docs/:slug" element={<DocsPage />} />
        {/* Already signed in — /login bounces home instead of 404ing. */}
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
