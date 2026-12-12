import { api, type Me } from "@/lib/api";
import Layout from "@/components/Layout";
import { ErrorBoundary } from "@/components/ui";
import Login from "@/pages/Login";
import Overview from "@/pages/Overview";
import { ApproachLights } from "@/components/brand";
import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

// Overview and Login ship in the entry chunk; every other page loads on
// first visit so the first paint doesn't pay for Settings or Team.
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

const pageFallback = (
  <div className="flex min-h-[50vh] items-center justify-center">
    <ApproachLights count={5} label="Loading" />
  </div>
);

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .me()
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

function Authed({ me, loading }: { me: Me | null; loading: boolean }) {
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <ApproachLights count={7} label="Loading Runway" />
      </div>
    );
  }
  if (!me) return <Login />;

  const page = (el: React.ReactNode) => (
    <Layout me={me}>
      <ErrorBoundary>
        <Suspense fallback={pageFallback}>{el}</Suspense>
      </ErrorBoundary>
    </Layout>
  );

  return (
    <Routes>
      <Route path="/" element={page(<Overview />)} />
      <Route path="/projects" element={page(<Projects />)} />
      <Route path="/projects/:id" element={page(<ProjectPage />)} />
      <Route path="/deployments" element={page(<DeploymentsPage />)} />
      <Route path="/deployments/:id" element={page(<DeploymentPage />)} />
      <Route path="/teams" element={page(<TeamsPage />)} />
      <Route path="/teams/:id" element={page(<TeamPage me={me} />)} />
      <Route path="/invites/:id" element={page(<InvitePage />)} />
      <Route path="/notifications" element={page(<NotificationsPage />)} />
      <Route path="/activity" element={page(<ActivityPage />)} />
      <Route path="/usage" element={page(<UsagePage />)} />
      <Route path="/settings" element={page(<SettingsPage me={me} />)} />
      {/* Already signed in — /login bounces home instead of 404ing. */}
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="*" element={page(<NotFound />)} />
    </Routes>
  );
}
