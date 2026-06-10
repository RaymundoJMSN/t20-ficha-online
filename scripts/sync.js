export function buildSnapshot(actor) {
  return {
    characterId: actor.id,
    name: actor.name,
    data: actor.toObject(),
  };
}

export async function pushSnapshot(snapshot, { serviceUrl, secret, fetchImpl = fetch }) {
  const base = serviceUrl.replace(/\/$/, '');
  const res = await fetchImpl(`${base}/api/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-sync-secret': secret,
    },
    body: JSON.stringify(snapshot),
  });
  if (!res.ok) {
    throw new Error(`sync falhou: ${res.status}`);
  }
  return res.json();
}
