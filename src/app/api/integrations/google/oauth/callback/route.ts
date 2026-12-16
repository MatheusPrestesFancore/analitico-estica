// src/app/api/integrations/google/oauth/callback/route.ts
// Retorno do consentimento Google. Valida state (HMAC + expiração + cookie nonce),
// troca o código pelo refresh token e o armazena criptografado. Nenhum token é
// devolvido ao navegador.
import { NextRequest, NextResponse } from 'next/server';
import {
  exchangeCodeAndStore,
  GoogleOAuthError,
  OAUTH_NONCE_COOKIE,
  verifyOAuthState,
} from '@/src/services/integrations/googleOAuthService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function redirectTo(req: NextRequest, params: Record<string, string>) {
  const url = new URL('/configuracoes/integracoes', req.nextUrl.origin);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = NextResponse.redirect(url, { status: 303 });
  res.cookies.set(OAUTH_NONCE_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/integrations/google/oauth',
    maxAge: 0,
  });
  return res;
}

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const oauthError = params.get('error');
  if (oauthError) {
    return redirectTo(req, { google_oauth: 'error', reason: oauthError.slice(0, 80) });
  }

  try {
    const { uid } = verifyOAuthState(
      params.get('state') || '',
      req.cookies.get(OAUTH_NONCE_COOKIE)?.value
    );
    const code = params.get('code');
    if (!code) {
      throw new GoogleOAuthError('MISSING_CODE', 'Código de autorização ausente.');
    }
    await exchangeCodeAndStore(code, uid);
    return redirectTo(req, { google_oauth: 'connected' });
  } catch (err) {
    console.error('Falha no callback Google OAuth:', err);
    const reason = err instanceof GoogleOAuthError ? err.code : 'EXCHANGE_FAILED';
    return redirectTo(req, { google_oauth: 'error', reason });
  }
}
