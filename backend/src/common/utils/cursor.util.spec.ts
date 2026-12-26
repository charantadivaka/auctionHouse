import { BadRequestException } from '@nestjs/common';
import { decodeCursor, encodeCursor } from './cursor.util';

describe('cursor.util', () => {
  it('encodes and decodes keyset cursors round-trip', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const encoded = encodeCursor({ v: 150, t: '2026-12-01T10:00:00.000Z', id });
    expect(decodeCursor(encoded)).toEqual({
      v: 150,
      t: '2026-12-01T10:00:00.000Z',
      id,
    });
  });

  it('rejects malformed or invalid-UUID cursors with BadRequestException', () => {
    expect(() => decodeCursor('not-valid-base64-json')).toThrow(BadRequestException);
    const badUuid = Buffer.from(JSON.stringify({ v: 10, id: 'not-a-uuid' })).toString('base64url');
    expect(() => decodeCursor(badUuid)).toThrow(BadRequestException);
  });
});
