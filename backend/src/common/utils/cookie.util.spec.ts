import { Request } from 'express';
import { getCookieFromRequest } from './cookie.util';

describe('getCookieFromRequest', () => {
  it('returns parsed cookie from req.cookies when available', () => {
    const req = { cookies: { refreshToken: 'abc-123' }, headers: {} } as unknown as Request;
    expect(getCookieFromRequest(req, 'refreshToken')).toBe('abc-123');
  });

  it('parses and URL-decodes cookies from raw Cookie header', () => {
    const req = {
      headers: { cookie: 'foo=bar; refreshToken=tok%3D123%2B4; other=1' },
    } as unknown as Request;
    expect(getCookieFromRequest(req, 'refreshToken')).toBe('tok=123+4');
  });

  it('falls back to raw value on malformed URI encoding and returns null when absent', () => {
    const req = {
      headers: { cookie: 'bad=%E0%A4%A' },
    } as unknown as Request;
    expect(getCookieFromRequest(req, 'bad')).toBe('%E0%A4%A');
    expect(getCookieFromRequest(req, 'missing')).toBeNull();
  });
});
