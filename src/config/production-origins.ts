function httpsOrigin(value: string, variable: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${variable} must be a valid HTTPS origin`);
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      `${variable} must be an HTTPS origin without credentials, path, query, or fragment`,
    );
  }
  return url.origin;
}

export function resolveFrontendOrigins(
  frontendUrl: string | undefined,
  allowedOrigins: string | undefined,
  production: boolean,
): string[] {
  if (production && !frontendUrl?.trim())
    throw new Error(
      'FRONTEND_URL must be set to the canonical production frontend URL',
    );
  const canonicalUrl = frontendUrl?.trim();
  const configured = (
    allowedOrigins?.trim() ||
    canonicalUrl ||
    'http://localhost:3000'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (!configured.length)
    throw new Error('FRONTEND_URL must contain at least one allowed origin');
  if (!production) return configured;
  if (canonicalUrl) httpsOrigin(canonicalUrl, 'FRONTEND_URL');
  return [
    ...new Set(
      configured.map((origin) =>
        httpsOrigin(origin, 'FRONTEND_ALLOWED_ORIGINS'),
      ),
    ),
  ];
}
