import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { createActivityStore } from '../../../../src/activity-store.js';
import { PATH } from '../paths.js';

export const PENDING_STUDIO_KEY = 'jelly-move.pending-studio';

export function NewStudio() {
  const navigate = useNavigate();
  useEffect(() => {
    const activities = createActivityStore(window.localStorage);
    let id = sessionStorage.getItem(PENDING_STUDIO_KEY);
    if (!id || !activities.list().some((item) => item.id === id)) {
      id = activities.create().id;
      sessionStorage.setItem(PENDING_STUDIO_KEY, id);
    }
    navigate(PATH.studio(id), { replace: true });
  }, [navigate]);

  return <p className="hint">Starting a new activity.</p>;
}
