const OPTIMIZED_IMAGE_HOSTS = new Set(['res.cloudinary.com', 'ui-avatars.com']);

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
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    return OPTIMIZED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
};
