import { useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useMatch } from 'react-router-dom';
import { AuthDialogProvider, useAuthDialog } from './cloud/auth-dialog.jsx';
import { ActivityDetail } from './pages/ActivityDetail.jsx';
import { Auth } from './pages/Auth.jsx';
import { Explore } from './pages/Explore.jsx';
import { Library } from './pages/Library.jsx';
import { NewStudio } from './pages/NewStudio.jsx';
import { Play } from './pages/Play.jsx';
import { Publish } from './pages/Publish.jsx';
import { Studio } from './pages/Studio.jsx';
import { PATH } from './paths.js';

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
      <Auth />
    </AuthDialogProvider>
  );
}
