export function expectedSongSettings(item) {
  if (!item) return undefined;
  return { target_key: item.target_key || null, capo: item.capo === '' || item.capo == null ? null : Number(item.capo) };
}

export async function saveSetlistChange(action, payload, t, items = []) {
  const send = async (body) => {
    const response = await fetch(`/setlists_api.php?action=${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const result = await send(payload);
  if (result.status !== 409 || !result.data.conflict) return result.data;

  const current = result.data.conflict;
  const orderConflict = Array.isArray(current);
  const titles = new Map([...(result.data.rows || []), ...items].map((item) => [
    Number(item.id), item.song_title || item.title,
  ]));
  const order = (ids) => ids.map((id) => titles.get(Number(id)) || `#${id}`).join(' → ');
  const settings = (item) => `${item.target_key || '—'} · Capo ${item.capo ?? '—'}`;
  const serverValue = orderConflict ? order(current) : settings(current);
  const localValue = orderConflict
    ? order(payload.items.map((item) => item.id))
    : settings({ ...current, ...payload });
  const message = [
    t('setlists.editConflict', 'Մեկ ուրիշը փոխել է այս երգացանկը։'),
    `${t('setlists.serverVersion', 'Ընթացիկ տարբերակը')} · ${serverValue}`,
    `${t('setlists.localVersion', 'Ձեր տարբերակը')} · ${localValue}`,
    t('setlists.applyLocalVersion', 'Կիրառե՞լ ձեր տարբերակը։'),
  ].join('\n\n');
  if (!window.confirm(message)) return { ok: false, cancelled: true };

  const retryPayload = { ...payload };
  if (orderConflict) {
    const requested = payload.items.map((item) => Number(item.id));
    if (current.length !== requested.length || current.some((id) => !requested.includes(Number(id)))) {
      return { ok: false, error: t('setlists.orderItemsChanged', 'Երգերի ցանկը փոխվել է։ Թարմացրեք և նորից դասավորեք։') };
    }
    retryPayload.expected_order = current;
  } else {
    retryPayload.expected_item = current;
  }
  const retry = await send(retryPayload);
  if (retry.status === 409) {
    return { ok: false, error: t('setlists.editConflictRetry', 'Կրկին փոփոխություն է կատարվել։ Թարմացրեք և նորից փորձեք։') };
  }
  return retry.data;
}
