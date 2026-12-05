// Limpia la caché de búsquedas de una palabra en los servidores desplegados (por ejemplo Render),
// usando CLIPLEX_ADMIN_URLS (separadas por comas) y ADMIN_TOKEN. Sin ellas, no hace nada.
export async function purgeRemoteServers(word, lang) {
  const urls = (process.env.CLIPLEX_ADMIN_URLS || '')
    .split(',')
    .map((url) => url.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (!urls.length) return;
  if (!process.env.ADMIN_TOKEN) {
    console.warn('  ! CLIPLEX_ADMIN_URLS está definido pero falta ADMIN_TOKEN; no se limpian servidores.');
    return;
  }

  for (const url of urls) {
    try {
      const response = await fetch(`${url}/api/admin/purge-word`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.ADMIN_TOKEN}`
        },
        body: JSON.stringify({ word, targetLang: lang }),
        signal: AbortSignal.timeout(30_000)
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      console.log(`  · ${url}: ${data.deletedSearches} búsquedas borradas.`);
    } catch (error) {
      console.warn(`  ! ${url}: no se pudo limpiar la caché (${error.message}).`);
    }
  }
}

/** Servidores de CLIPLEX_ADMIN_URLS (sin barra final); [] si falta la variable o ADMIN_TOKEN. */
export function getAdminServers() {
  const urls = (process.env.CLIPLEX_ADMIN_URLS || '')
    .split(',')
    .map((url) => url.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (urls.length && !process.env.ADMIN_TOKEN) {
    console.warn('  ! CLIPLEX_ADMIN_URLS está definido pero falta ADMIN_TOKEN; se ignoran los servidores.');
    return [];
  }
  return urls;
}

/** POST autenticado a un endpoint admin de un servidor. Lanza un error si no responde 2xx. */
export async function adminRequest(url, path, body) {
  const response = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.ADMIN_TOKEN}`
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
  return data;
}
