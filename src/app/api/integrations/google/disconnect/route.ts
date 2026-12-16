// src/app/api/integrations/google/disconnect/route.ts
// Revoga o refresh token no Google e o remove do cofre. Somente administrador geral.
import { NextRequest, NextResponse } from 'next/server';
import {
  AuthHttpError,
  handleAuthOrConfigError,
  requireAdminSession,
  requireAuthenticatedSession,
} from '@/src/services/auth/firebaseServerAuth';
import { disconnectStoredOAuth } from '@/src/services/integrations/googleOAuthService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireAuthenticatedSession(req);
    requireAdminSession(session);
    if (session.admin_restricted) {
      throw new AuthHttpError(
        403,
        'FULL_ADMIN_REQUIRED',
        'Somente administradores sem restrição de unidades podem desconectar a conta Google.'
      );
    }
    const result = await disconnectStoredOAuth(session.user.user_id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
