import { SetMetadata } from '@nestjs/common';
import type { ApiTokenGrant } from '@asobeast/shared';

export const SESSION_OR_GRANT_KEY = 'auth:sessionOrGrant';

export const GRANT_NEEDED: Record<ApiTokenGrant, string> = {
  'reviews:post':
    'This token may not post review replies. The owner can mint a write token with the reviews:post grant, or post from a signed in session.',
};

export const SessionOrGrant = (grant: ApiTokenGrant) =>
  SetMetadata(SESSION_OR_GRANT_KEY, grant);
