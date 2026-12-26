import { BadRequestException } from '@nestjs/common';

export interface CursorPayload {
  v: string | number;
  id: string;
  t?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(raw: string): CursorPayload {
  if (!raw || typeof raw !== 'string') {
    throw new BadRequestException('Invalid pagination cursor');
  }
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      (typeof parsed.v !== 'string' && typeof parsed.v !== 'number') ||
      typeof parsed.id !== 'string' ||
      !UUID_REGEX.test(parsed.id) ||
      (parsed.t !== undefined && typeof parsed.t !== 'string')
    ) {
      throw new Error('Malformed cursor fields');
    }
    return {
      v: parsed.v,
      id: parsed.id,
      ...(parsed.t !== undefined ? { t: parsed.t } : {}),
    };
  } catch {
    throw new BadRequestException('Invalid pagination cursor');
  }
}
