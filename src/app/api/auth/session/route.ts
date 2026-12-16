// src/app/api/auth/session/route.ts
import { NextRequest, NextResponse } from 'next/server';
import {
  handleAuthOrConfigError,
  requireAuthenticatedSession,
} from '@/src/services/auth/firebaseServerAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireAuthenticatedSession(req);
    return NextResponse.json({ authenticated: true, session });
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(
      { authenticated: false, session: null, ...mapped.body },
      { status: mapped.status }
    );
  }
}
