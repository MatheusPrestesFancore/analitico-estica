// src/app/api/integrations/google/oauth/start/route.ts
// Inicia a autorização Google OAuth 2.0 (somente administrador autenticado).
// Retorna a URL de consentimento; o navegador navega até ela. O nonce fica em cookie
// httpOnly e o state é assinado com HMAC (verificados no callback).
import { NextRequest, NextResponse } from 'next/server';
import {
  handleAuthOrConfigError,
  requireAdminSession,
  requireAuthenticatedSession,
} from '@/src/services/auth/firebaseServerAuth';
import {
  buildGoogleConsentUrl,
  createOAuthState,
  isOAuthConnectFlowAvailable,
  OAUTH_NONCE_COOKIE,
} from '@/src/services/integrations/googleOAuthService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireAuthenticatedSession(req);
    requireAdminSession(session);

    if (!isOAuthConnectFlowAvailable()) {
      return NextResponse.json(
        {
          error:
            'Fluxo OAuth indisponível: configure GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REDIRECT_URI, GOOGLE_TOKEN_ENCRYPTION_KEY, SYNC_SERVICE_EMAIL e SYNC_SERVICE_PASSWORD na Vercel.',
          code: 'OAUTH_NOT_CONFIGURED',
        },
        { status: 503 }
      );
    }

    const { state, nonce } = createOAuthState(session.user.user_id);
    const url = buildGoogleConsentUrl(state);
    const res = NextResponse.json({ url });
    res.cookies.set(OAUTH_NONCE_COOKIE, nonce, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/integrations/google/oauth',
      maxAge: 600,
    });
    return res;
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
