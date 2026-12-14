import type { ApiTokenGrant, ApiTokenScope } from '@asobeast/shared';
import type { User, Workspace } from '@prisma/client';

export interface SessionClaims {
  sub: string;
  sv: number;
  jti: string;
}

export type AccountUser = User & { workspace: Workspace };

export type AuthCredential = 'session' | 'token';

export interface ResolvedToken {
  id: string;
  user: AccountUser;
  scope: ApiTokenScope;
  grants: ApiTokenGrant[];
}

export type AuthenticatedRequest = {
  user?: AccountUser;
  credential?: AuthCredential;
  tokenScope?: ApiTokenScope;
  tokenId?: string;
  tokenGrants?: ApiTokenGrant[];
  sessionId?: string;
};
