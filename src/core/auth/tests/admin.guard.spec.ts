import { type ExecutionContext, ForbiddenException } from '@nestjs/common';
import { AdminGuard } from '../guards/admin.guard';

describe('AdminGuard', () => {
  const check = (user: unknown) =>
    new AdminGuard().canActivate({
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext);

  it('lets an admin through', () => {
    expect(check({ role: 'ADMIN' })).toBe(true);
  });

  it.each([
    ['a customer', { role: 'CUSTOMER' }],
    ['a request that is not signed in', null],
    ['a request that was never checked', undefined],
  ])('refuses %s', (_name, user) => {
    expect(() => check(user)).toThrow(ForbiddenException);
  });
});
