import { createCorsOriginValidator, parseAllowedOrigins } from './cors.util';

describe('cors.util', () => {
  it('parses, normalizes trailing slashes, and deduplicates multiple origins', () => {
    const origins = parseAllowedOrigins(
      'https://app.example.com/, http://localhost:3000',
      'https://admin.example.com, https://app.example.com',
    );
    expect(origins).toEqual([
      'https://app.example.com',
      'http://localhost:3000',
      'https://admin.example.com',
    ]);
  });

  it('defaults to http://localhost:3000 when env values are missing', () => {
    expect(parseAllowedOrigins()).toEqual(['http://localhost:3000']);
  });

  it('allows configured origins and requests without Origin, rejecting others', () => {
    const validator = createCorsOriginValidator(['https://app.example.com']);

    const allowOrigin = jest.fn();
    validator('https://app.example.com/', allowOrigin);
    expect(allowOrigin).toHaveBeenCalledWith(null, true);

    const allowNoOrigin = jest.fn();
    validator(undefined, allowNoOrigin);
    expect(allowNoOrigin).toHaveBeenCalledWith(null, true);

    const rejectOrigin = jest.fn();
    validator('https://evil.example.com', rejectOrigin);
    expect(rejectOrigin.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(rejectOrigin.mock.calls[0][1]).toBe(false);
  });
});
