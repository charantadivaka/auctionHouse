import { Request } from 'express';

export function getCookieFromRequest(req: Request, name: string): string | null {
  const cookieMap = (req as any).cookies;
  if (cookieMap && typeof cookieMap[name] === 'string' && cookieMap[name].length > 0) {
    return cookieMap[name];
  }

  const header = req.headers?.cookie;
  if (!header || typeof header !== 'string') {
    return null;
  }

  for (const part of header.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex === -1) continue;
    const key = part.slice(0, eqIndex).trim();
    if (key === name) {
      const rawVal = part.slice(eqIndex + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }

  return null;
}
