export const PATH = {
  library: '/library',
  explore: '/explore',
  auth: '/auth',
  studioNew: '/studio/new',
  legacy: '/legacy.html',
  play(id) {
    return `/local/play/${id}`;
  },
  publish(id) {
    return `/publish/${id}`;
  },
  activity(id) {
    return `/explore/${id}`;
  },
  activityVersion(id, versionId) {
    return `/explore/${id}/version/${versionId}`;
  },
  studio(id, step = 'name') {
    return `/studio/${id}/${step}`;
  },
};
