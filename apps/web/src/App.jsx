import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useMatch } from 'react-router-dom';
import { AuthDialogProvider, useAuthDialog } from './cloud/auth-dialog.jsx';
import { Auth } from './pages/Auth.jsx';
import { PATH } from './paths.js';

const ActivityDetail = lazy(() => import('./pages/ActivityDetail.jsx').then((module) => ({ default: module.ActivityDetail })));
const Explore = lazy(() => import('./pages/Explore.jsx').then((module) => ({ default: module.Explore })));
const Library = lazy(() => import('./pages/Library.jsx').then((module) => ({ default: module.Library })));
const NewStudio = lazy(() => import('./pages/NewStudio.jsx').then((module) => ({ default: module.NewStudio })));
const Play = lazy(() => import('./pages/Play.jsx').then((module) => ({ default: module.Play })));
const Publish = lazy(() => import('./pages/Publish.jsx').then((module) => ({ default: module.Publish })));
const Studio = lazy(() => import('./pages/Studio.jsx').then((module) => ({ default: module.Studio })));

function Frame() {
  const playing = useMatch('/local/play/:localId');
  return (
    <div className={playing ? 'page is-playing' : 'page'}>
      <Outlet />
    </div>
  );
}

function AuthEntry() {
  const { openAuth } = useAuthDialog();
  useEffect(() => {
    openAuth();
  }, [openAuth]);
  return <Library />;
}

function ExploreActivity() {
  return (
    <>
      <Explore />
      <ActivityDetail />
    </>
  );
}

function StudioIndex() {
  return <Navigate to="name" replace />;
}

export function App() {
  return (
    <AuthDialogProvider>
      <Suspense fallback={<p className="hint">Loading.</p>}>
        <Routes>
          <Route element={<Frame />}>
            <Route path="/" element={<Navigate to={PATH.library} replace />} />
            <Route path={PATH.library} element={<Library />} />
            <Route path="/explore/:activityId/version/:versionId" element={<ExploreActivity />} />
            <Route path="/explore/:activityId" element={<ExploreActivity />} />
            <Route path={PATH.explore} element={<Explore />} />
            <Route path="/publish/:localId" element={<Publish />} />
            <Route path={PATH.auth} element={<AuthEntry />} />
            <Route path={PATH.studioNew} element={<NewStudio />} />
            <Route path="/studio/:id" element={<StudioIndex />} />
            <Route path="/studio/:id/:step" element={<Studio />} />
            <Route path="/local/play/:localId" element={<Play />} />
            <Route path="*" element={<Navigate to={PATH.library} replace />} />
          </Route>
        </Routes>
      </Suspense>
      <Auth />
    </AuthDialogProvider>
  );
}
