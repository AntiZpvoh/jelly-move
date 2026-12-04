export function accountDisplayName(metadata, profileName) {
  if (typeof profileName === 'string' && profileName.trim()) return profileName.trim();
  const meta = metadata ?? {};
  for (const key of ['full_name', 'name']) {
    const value = meta[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return 'Member';
}
