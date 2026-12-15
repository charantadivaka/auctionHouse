import { parseTrustProxySetting } from './proxy.util';

describe('parseTrustProxySetting', () => {
  it('defaults to 1 hop in production and false in non-production when unset', () => {
    expect(parseTrustProxySetting(undefined, 'production')).toBe(1);
    expect(parseTrustProxySetting('', 'production')).toBe(1);
    expect(parseTrustProxySetting(undefined, 'development')).toBe(false);
    expect(parseTrustProxySetting(undefined, 'test')).toBe(false);
  });

  it('parses booleans, hop counts, and Express trust-proxy presets/CIDRs', () => {
    expect(parseTrustProxySetting('true', 'development')).toBe(true);
    expect(parseTrustProxySetting('false', 'production')).toBe(false);
    expect(parseTrustProxySetting('0', 'production')).toBe(false);
    expect(parseTrustProxySetting('2', 'production')).toBe(2);
    expect(parseTrustProxySetting('loopback, linklocal', 'production')).toBe('loopback, linklocal');
  });
});
