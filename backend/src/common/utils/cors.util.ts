export function parseAllowedOrigins(frontendUrl?: string, extraOrigins?: string): string[] {
  const combined = [frontendUrl || 'http://localhost:3000', extraOrigins || '']
    .join(',')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return Array.from(new Set(combined));
}

export function createCorsOriginValidator(
  allowedOrigins: string[],
): (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => void {
  const allowedSet = new Set(allowedOrigins.map((origin) => origin.replace(/\/+$/, '')));

  return (origin, callback) => {
    // Allow requests without an Origin header (e.g., server-to-server calls, curl, healthchecks)
    if (!origin) {
      return callback(null, true);
    }

    const normalized = origin.replace(/\/+$/, '');
    if (allowedSet.has(normalized)) {
      return callback(null, true);
    }

    return callback(new Error(`Origin ${origin} not allowed by CORS`), false);
  };
}
