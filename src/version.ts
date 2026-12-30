/** The app that is open now. `built` is empty while developing. */
declare const __RELEASE__: { version: string; built: string };
export const RELEASE = __RELEASE__;

/** The version on the site when that is not the one that is open, else null. Throws without a connection. */
export async function newerVersion(): Promise<string | null> {
  const response = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Version check failed: ${response.status}`);
  const { version, built } = await response.json();
  if (typeof version !== 'string' || typeof built !== 'string') throw new Error('Version check failed: unreadable');
  return built === RELEASE.built ? null : version;
}

/** Opens the newest version. A plain reload can show the old page, because browsers keep it for ten minutes. */
export async function refresh() {
  const response = await fetch(location.href, { cache: 'reload', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Refresh failed: ${response.status}`);
  await response.text();
  location.reload();
}
