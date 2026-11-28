// Ask the site Worker to purge its Workers Cache. Only the Worker that owns a cache can purge it,
// so this goes through the SITE service binding to an internal route of the site.

export async function purgeSiteCache(env: Env) {
  if (!env.PURGE_SECRET) {
    console.warn('PURGE_SECRET is not set; the site cache was not purged');
    return;
  }

  try {
    let response = await env.SITE.fetch(
      new URL('/__internal/purge-cache', env.SITE_URL),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.PURGE_SECRET}`,
          // SvelteKit's CSRF check rejects form-like POSTs without an Origin header.
          'Content-Type': 'application/json',
        },
        body: '{}',
      }
    );
    if (!response.ok) {
      console.error(
        'Site cache purge failed',
        response.status,
        await response.text()
      );
    }
  } catch (e) {
    console.error('Site cache purge failed', e);
  }
}
