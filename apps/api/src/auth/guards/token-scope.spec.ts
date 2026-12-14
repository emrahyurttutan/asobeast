import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedRequest } from '../auth.types';
import { SpendsStoreCapacity } from '../decorators/spends-store-capacity.decorator';
import { SessionOnly } from '../decorators/session-only.decorator';
import {
  GRANT_NEEDED,
  SessionOrGrant,
} from '../decorators/session-or-grant.decorator';
import { ReadOnlyEndpoint } from '../read-access';
import { TokenScopeGuard } from './token-scope.guard';

function contextFor(
  req: AuthenticatedRequest & { method: string },
  ...decorators: MethodDecorator[]
) {
  const handler = () => undefined;
  for (const decorate of decorators) {
    (decorate as (target: unknown) => void)(handler);
  }
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => handler,
    getClass: () => class Controller {},
  } as unknown as ExecutionContext;
}

describe('TokenScopeGuard', () => {
  const guard = new TokenScopeGuard(new Reflector());

  it('lets a session change anything', () => {
    expect(guard.canActivate(contextFor({ method: 'POST' }))).toBe(true);
  });

  it('lets a read-only token read', () => {
    expect(
      guard.canActivate(contextFor({ method: 'GET', tokenScope: 'read' })),
    ).toBe(true);
  });

  it('refuses a write from a read-only token', () => {
    expect(() =>
      guard.canActivate(contextFor({ method: 'POST', tokenScope: 'read' })),
    ).toThrow(ForbiddenException);
  });

  it('lets a write-scoped token write', () => {
    expect(
      guard.canActivate(contextFor({ method: 'DELETE', tokenScope: 'write' })),
    ).toBe(true);
  });

  it('lets a read-only token reach a lookup that spends store capacity', () => {
    expect(
      guard.canActivate(
        contextFor(
          { method: 'GET', tokenScope: 'read' },
          SpendsStoreCapacity(),
        ),
      ),
    ).toBe(true);
  });

  it('lets a read-only token reach a read-only endpoint served over POST', () => {
    expect(
      guard.canActivate(
        contextFor({ method: 'POST', tokenScope: 'read' }, ReadOnlyEndpoint()),
      ),
    ).toBe(true);
  });

  describe('a route that needs a signed in session', () => {
    it('lets a session use it', () => {
      expect(
        guard.canActivate(
          contextFor({ method: 'POST', credential: 'session' }, SessionOnly()),
        ),
      ).toBe(true);
    });

    it.each(['read', 'write'] as const)(
      'refuses a %s-scoped token',
      (tokenScope) => {
        expect(() =>
          guard.canActivate(
            contextFor(
              { method: 'POST', credential: 'token', tokenScope },
              SessionOnly(),
            ),
          ),
        ).toThrow(ForbiddenException);
      },
    );

    it('says a session is needed, not that the token is read-only', () => {
      expect(() =>
        guard.canActivate(
          contextFor(
            { method: 'POST', credential: 'token', tokenScope: 'read' },
            SessionOnly(),
          ),
        ),
      ).toThrow('signed in session');
    });

    it('refuses a token on a read served over GET too', () => {
      expect(() =>
        guard.canActivate(
          contextFor(
            { method: 'GET', credential: 'token', tokenScope: 'write' },
            SessionOnly(),
          ),
        ),
      ).toThrow(ForbiddenException);
    });

    it('leaves an ordinary write open to a write-scoped token', () => {
      expect(
        guard.canActivate(
          contextFor({
            method: 'POST',
            credential: 'token',
            tokenScope: 'write',
          }),
        ),
      ).toBe(true);
    });
  });

  describe('a route a session or a granted token may use', () => {
    const grantedRoute = () => SessionOrGrant('reviews:post');

    it('lets a session through', () => {
      expect(
        guard.canActivate(
          contextFor({ method: 'POST', credential: 'session' }, grantedRoute()),
        ),
      ).toBe(true);
    });

    it('lets a write token with the grant through', () => {
      expect(
        guard.canActivate(
          contextFor(
            {
              method: 'POST',
              credential: 'token',
              tokenScope: 'write',
              tokenGrants: ['reviews:post'],
            },
            grantedRoute(),
          ),
        ),
      ).toBe(true);
    });

    it('refuses a write token without the grant with GRANT_NEEDED', () => {
      expect(() =>
        guard.canActivate(
          contextFor(
            {
              method: 'POST',
              credential: 'token',
              tokenScope: 'write',
              tokenGrants: [],
            },
            grantedRoute(),
          ),
        ),
      ).toThrow(GRANT_NEEDED['reviews:post']);
    });

    it('refuses a read token that somehow carries the grant', () => {
      expect(() =>
        guard.canActivate(
          contextFor(
            {
              method: 'POST',
              credential: 'token',
              tokenScope: 'read',
              tokenGrants: ['reviews:post'],
            },
            grantedRoute(),
          ),
        ),
      ).toThrow(ForbiddenException);
    });
  });
});
