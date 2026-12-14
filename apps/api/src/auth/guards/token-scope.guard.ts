import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { ApiTokenGrant } from '@asobeast/shared';
import type { AuthenticatedRequest } from '../auth.types';
import {
  GRANT_NEEDED,
  SESSION_OR_GRANT_KEY,
} from '../decorators/session-or-grant.decorator';
import { SESSION_ONLY_KEY } from '../decorators/session-only.decorator';
import { readsOnly } from '../read-access';

@Injectable()
export class TokenScopeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;

    const req = context
      .switchToHttp()
      .getRequest<Request & AuthenticatedRequest>();
    const grant = this.grantOf(context);
    if (grant && req.credential === 'token') {
      const granted =
        req.tokenScope === 'write' && req.tokenGrants?.includes(grant);
      if (!granted) throw new ForbiddenException(GRANT_NEEDED[grant]);
      return true;
    }
    if (req.credential === 'token' && this.sessionOnly(context)) {
      throw new ForbiddenException(
        'This needs a signed in session. A personal API token cannot do it.',
      );
    }
    if (req.tokenScope !== 'read') return true;
    if (readsOnly(this.reflector, context, req.method)) return true;

    throw new ForbiddenException(
      'This token is read-only. Mint a token with the write scope to change anything.',
    );
  }

  private grantOf(context: ExecutionContext): ApiTokenGrant | undefined {
    return this.reflector.getAllAndOverride<ApiTokenGrant | undefined>(
      SESSION_OR_GRANT_KEY,
      [context.getHandler(), context.getClass()],
    );
  }

  private sessionOnly(context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean>(SESSION_ONLY_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true
    );
  }
}
