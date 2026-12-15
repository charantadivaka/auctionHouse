export function parseTrustProxySetting(
  rawValue?: string,
  nodeEnv?: string,
): boolean | number | string {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!trimmed) {
    return nodeEnv === 'production' ? 1 : false;
  }

  const lower = trimmed.toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;

  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    return hops > 0 ? hops : false;
  }

  return trimmed;
}
