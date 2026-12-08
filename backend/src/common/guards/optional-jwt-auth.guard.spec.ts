import { ExecutionContext } from '@nestjs/common';
import { OptionalJwtAuthGuard } from './optional-jwt-auth.guard';

describe('OptionalJwtAuthGuard', () => {
  const guard = new OptionalJwtAuthGuard();
  const ctx = {} as ExecutionContext;

  it('returns authenticated user when present', () => {
    const user = { id: 'u1', role: 'user' };
    expect(guard.handleRequest(null, user, null, ctx)).toEqual(user);
  });

  it('returns null instead of throwing when unauthenticated or errored', () => {
    expect(guard.handleRequest(new Error('Unauthorized'), false, null, ctx)).toBeNull();
    expect(guard.handleRequest(null, undefined, null, ctx)).toBeNull();
  });
});
