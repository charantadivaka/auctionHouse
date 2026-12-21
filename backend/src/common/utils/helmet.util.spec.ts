import { createSecurityHeadersMiddlewares } from './helmet.util';

function runMiddlewares(
  middlewares: Array<(req: any, res: any, next: (err?: unknown) => void) => void>,
  path: string,
): Record<string, string> {
  const headers: Record<string, string> = {};
  const req: any = { path, url: path };
  const res: any = {
    setHeader: (key: string, value: string) => {
      headers[key.toLowerCase()] = String(value);
    },
    removeHeader: (key: string) => {
      delete headers[key.toLowerCase()];
    },
  };

  let idx = 0;
  const next = (err?: unknown) => {
    if (err) throw err;
    const mw = middlewares[idx++];
    if (mw) mw(req, res, next);
  };
  next();
  return headers;
}

describe('createSecurityHeadersMiddlewares', () => {
  it('sets Cross-Origin-Resource-Policy: cross-origin and omits upgrade-insecure-requests on HTTP dev', () => {
    const middlewares = createSecurityHeadersMiddlewares({
      nodeEnv: 'development',
      backendUrl: 'http://localhost:3001',
    });

    const apiHeaders = runMiddlewares(middlewares, '/auctions');
    expect(apiHeaders['cross-origin-resource-policy']).toBe('cross-origin');
    expect(apiHeaders['content-security-policy']).toContain("script-src 'self'");
    expect(apiHeaders['content-security-policy']).not.toContain('upgrade-insecure-requests');
  });

  it('allows Swagger UI inline scripts/styles on /api/docs only outside production', () => {
    const devMiddlewares = createSecurityHeadersMiddlewares({
      nodeEnv: 'development',
      backendUrl: 'http://localhost:3001',
    });
    const docsHeaders = runMiddlewares(devMiddlewares, '/api/docs');
    expect(docsHeaders['content-security-policy']).toContain("script-src 'self' 'unsafe-inline'");
    expect(docsHeaders['content-security-policy']).toContain("style-src 'self' 'unsafe-inline'");
    expect(docsHeaders['content-security-policy']).not.toContain('upgrade-insecure-requests');

    const prodMiddlewares = createSecurityHeadersMiddlewares({
      nodeEnv: 'production',
      backendUrl: 'https://api.example.com',
    });
    const prodDocsHeaders = runMiddlewares(prodMiddlewares, '/api/docs');
    expect(prodDocsHeaders['content-security-policy']).toContain("script-src 'self'");
    expect(prodDocsHeaders['content-security-policy']).not.toContain("'unsafe-inline'");
    expect(prodDocsHeaders['content-security-policy']).toContain('upgrade-insecure-requests');
  });
});
