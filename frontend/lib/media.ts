const getApiOrigin = (): string => {
  const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
  try {
    return new URL(baseUrl).origin;
  } catch {
    return 'http://localhost:3001';
  }
};

export const getImageUrl = (path?: string | null): string => {
  if (!path) return '';
  const trimmed = path.trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
    return `${baseUrl}${trimmed}`;
  }
  return '';
};

export const isNextImageSafe = (url?: string | null): boolean => {
  if (!url) return false;
  if (url.startsWith('https://')) return true;
  if (url.startsWith('http://localhost:3001/uploads/')) return true;
  const apiOrigin = getApiOrigin();
  if (url.startsWith(`${apiOrigin}/uploads/`)) return true;
  return false;
};
