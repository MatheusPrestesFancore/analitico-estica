// src/app/api/integrations/google/status/route.ts
// Status da conexão Google (sem expor tokens). Somente administrador.
import { NextRequest, NextResponse } from 'next/server';
import {
  handleAuthOrConfigError,
  requireAdminSession,
  requireAuthenticatedSession,
} from '@/src/services/auth/firebaseServerAuth';
import { getGoogleOAuthStatus } from '@/src/services/integrations/googleOAuthService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireAuthenticatedSession(req);
    requireAdminSession(session);
    return NextResponse.json(await getGoogleOAuthStatus());
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
