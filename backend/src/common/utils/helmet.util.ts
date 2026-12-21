import helmet from 'helmet';
import { Request, Response, NextFunction } from 'express';

export interface SecurityHelmetOptions {
  nodeEnv?: string;
  backendUrl?: string;
}

export function createSecurityHeadersMiddlewares(options: SecurityHelmetOptions) {
  const isProd = options.nodeEnv === 'production';
  const isHttpsDeployment =
    isProd || (options.backendUrl || '').trim().toLowerCase().startsWith('https://');

  const baseHelmet = helmet({
    // COEP disabled because the API serves Cloudinary/avatar image URLs referenced cross-origin.
    crossOriginEmbedderPolicy: false,
    // Allow cross-origin embedding of local /uploads/* assets by the Next.js frontend.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
  });

  const apiCsp = helmet.contentSecurityPolicy({
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https://res.cloudinary.com', 'https://ui-avatars.com'],
      fontSrc: ["'self'"],
      connectSrc: ["'self'"],
      frameSrc: ["'none'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: isHttpsDeployment ? [] : null,
    },
  });

  const swaggerCsp = helmet.contentSecurityPolicy({
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https://validator.swagger.io'],
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      frameSrc: ["'none'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: isHttpsDeployment ? [] : null,
    },
  });

  const cspMiddleware = (req: Request, res: Response, next: NextFunction) => {
    const reqPath = req.path || req.url || '';
    if (!isProd && (reqPath === '/api/docs' || reqPath.startsWith('/api/docs/'))) {
      return swaggerCsp(req, res, next);
    }
    return apiCsp(req, res, next);
  };

  return [baseHelmet, cspMiddleware];
}
