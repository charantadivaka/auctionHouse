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
