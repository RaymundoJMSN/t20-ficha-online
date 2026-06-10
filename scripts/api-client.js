function base(serviceUrl) {
  return serviceUrl.replace(/\/$/, '');
}

export async function createPlayer(characterId, name, { serviceUrl, secret, fetchImpl = fetch }) {
  const res = await fetchImpl(`${base(serviceUrl)}/api/players`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-sync-secret': secret },
    body: JSON.stringify({ characterId, name }),
  });
  if (!res.ok) throw new Error(`createPlayer falhou: ${res.status}`);
  return res.json();
}

export async function revokePlayer(characterId, { serviceUrl, secret, fetchImpl = fetch }) {
  const res = await fetchImpl(`${base(serviceUrl)}/api/players/${encodeURIComponent(characterId)}`, {
    method: 'DELETE',
    headers: { 'x-sync-secret': secret },
  });
  if (!res.ok) throw new Error(`revokePlayer falhou: ${res.status}`);
  if (res.status === 204) return {};
  return res.json();
}

export function buildMagicLink(serviceUrl, token) {
  return `${base(serviceUrl)}/?t=${token}`;
}
