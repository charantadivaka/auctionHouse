import { plainToInstance, Transform } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export enum NodeEnvironment {
  DEVELOPMENT = 'development',
  PRODUCTION = 'production',
  TEST = 'test',
}

const HTTP_URL_OPTIONS = {
  protocols: ['http', 'https'],
  require_protocol: true,
  require_tld: false,
};

const emptyToUndefined = ({ value }: { value: unknown }) => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
};

const toOptionalInt = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return undefined;
    if (!/^-?\d+$/.test(trimmed)) return NaN;
    return Number(trimmed);
  }
  return value;
};

const toLowercaseOptional = ({ value }: { value: unknown }) => {
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
};

export class EnvironmentVariables {
  @Transform(toLowercaseOptional)
  @IsOptional()
  @IsEnum(NodeEnvironment)
  NODE_ENV?: NodeEnvironment;

  @Transform(toOptionalInt)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  APP_PORT?: number;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  DB_HOST?: string;

  @Transform(toOptionalInt)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  DB_PORT?: number;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  DB_USERNAME?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  DB_PASSWORD?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  DB_NAME?: string;

  @Transform(toLowercaseOptional)
  @IsOptional()
  @IsIn(['true', 'false'])
  DB_SYNCHRONIZE?: string;

  @Transform(toLowercaseOptional)
  @IsOptional()
  @IsIn(['true', 'false'])
  DB_MIGRATIONS_RUN?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  REDIS_HOST?: string;

  @Transform(toOptionalInt)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  REDIS_PORT?: number;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  REDIS_PASSWORD?: string;

  @Transform(emptyToUndefined)
  @IsString()
  @MinLength(32, { message: 'JWT_SECRET must be at least 32 characters long' })
  JWT_SECRET!: string;

  @Transform(emptyToUndefined)
  @IsString()
  @MinLength(32, { message: 'JWT_REFRESH_SECRET must be at least 32 characters long' })
  JWT_REFRESH_SECRET!: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(32, { message: 'JWT_OTP_SECRET must be at least 32 characters long when set' })
  JWT_OTP_SECRET?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @Matches(/^\d+\s*([smhd]?)$/i, {
    message: 'JWT_EXPIRES_IN must be a duration such as 900, 15m, 1h, or 7d',
  })
  JWT_EXPIRES_IN?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUrl(HTTP_URL_OPTIONS, { message: 'FRONTEND_URL must be a valid http(s) URL' })
  FRONTEND_URL?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUrl(HTTP_URL_OPTIONS, { message: 'BACKEND_URL must be a valid http(s) URL' })
  BACKEND_URL?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUrl(HTTP_URL_OPTIONS, { message: 'GOOGLE_CALLBACK_URL must be a valid http(s) URL' })
  GOOGLE_CALLBACK_URL?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  CORS_ORIGINS?: string;

  @Transform(toLowercaseOptional)
  @IsOptional()
  @IsIn(['lax', 'strict', 'none'])
  COOKIE_SAME_SITE?: string;

  @Transform(toOptionalInt)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  SMTP_PORT?: number;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  TRUST_PROXY?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(16, { message: 'PAYMENT_WEBHOOK_SECRET must be at least 16 characters long when set' })
  PAYMENT_WEBHOOK_SECRET?: string;
}

function isValidHttpUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateEnv(config: Record<string, unknown>): Record<string, unknown> {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: false,
  });

  const errors = validateSync(validated, {
    skipMissingProperties: false,
    whitelist: false,
  });

  const messages: string[] = [];

  for (const err of errors) {
    if (err.constraints) {
      messages.push(...Object.values(err.constraints));
    }
  }

  if (
    validated.JWT_SECRET &&
    validated.JWT_REFRESH_SECRET &&
    validated.JWT_SECRET === validated.JWT_REFRESH_SECRET
  ) {
    messages.push('JWT_REFRESH_SECRET must be different from JWT_SECRET');
  }

  if (validated.CORS_ORIGINS) {
    const invalidOrigins = validated.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0 && !isValidHttpUrl(origin));
    if (invalidOrigins.length > 0) {
      messages.push(`CORS_ORIGINS contains invalid http(s) URL(s): ${invalidOrigins.join(', ')}`);
    }
  }

  if (messages.length > 0) {
    throw new Error(`Environment validation failed:\n- ${messages.join('\n- ')}`);
  }

  const merged: Record<string, unknown> = { ...config };
  for (const [key, value] of Object.entries(validated)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }

  return merged;
}
