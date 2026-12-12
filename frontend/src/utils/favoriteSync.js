import { enqueueOfflineAction, getPendingActions } from './offlineQueue.js';

const FAVORITE_URL = '/user_favorites_api.php?action=set_favorite';

export function saveFavoriteIntent(userId, song, favorite) {
  const songId = Number(song.song_id ?? song.id);
  enqueueOfflineAction({
    userId,
    url: FAVORITE_URL,
    body: { song_id: songId, favorite, target_key: song.target_key },
    dedupeKey: `favorite:${songId}`,
  });
  try {
    const current = JSON.parse(localStorage.getItem('wp_user_favorites_cache') || '[]');
    const items = Array.isArray(current) ? current : [];
    const updated = items.filter((item) => Number(item.song_id ?? item.id) !== songId);
    if (favorite) updated.unshift({ ...song, id: songId, song_id: songId });
    localStorage.setItem('wp_user_favorites_cache', JSON.stringify(updated));
  } catch {
    // The pending action is already stored.
  }
}

export function mergePendingFavorites(userId, rows) {
  const songs = new Map(rows.map((song) => [Number(song.song_id ?? song.id), song]));
  let cached = [];
  try {
    const parsed = JSON.parse(localStorage.getItem('wp_user_favorites_cache') || '[]');
    if (Array.isArray(parsed)) cached = parsed;
  } catch {
    // An unreadable cache has no song metadata to merge.
  }
  for (const { url, body } of getPendingActions(userId)) {
    if (url !== FAVORITE_URL) continue;
    if (!body.favorite) {
      songs.delete(body.song_id);
    } else if (!songs.has(body.song_id)) {
      const song = cached.find((entry) => Number(entry.song_id ?? entry.id) === body.song_id);
      if (song) songs.set(body.song_id, song);
    }
  }
  return Array.from(songs.values());
}

export function applyPendingFavoriteIds(userId, ids) {
  const updated = new Set(ids);
  for (const { url, body } of getPendingActions(userId)) {
    if (url !== FAVORITE_URL) continue;
    if (body.favorite) updated.add(body.song_id);
    else updated.delete(body.song_id);
  }
  return updated;
}
