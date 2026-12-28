import { NextRequest, NextResponse } from 'next/server';
import {
  clearOAuthModeCookie,
  clearOAuthStateCookie,
  createDesktopGrantTicket,
  exchangeAuthorizationCode,
  fetchGmailProfile,
  readOAuthMode,
  GMAIL_OAUTH_STATE_COOKIE,
  getGmailConfig,
  mergeGrantIntoCollection,
  readGrantCollection,
  validateOAuthState,
  writeGrantCookie,
  type GmailOAuthMode,
} from '@/lib/gmail/server';
import { GMAIL_OAUTH_RESULT_EVENT } from '@/lib/gmail/shared';

export const dynamic = 'force-dynamic';

function redirectHome(request: NextRequest, status: string): NextResponse {
  const url = new URL('/', request.url);
  url.searchParams.set('gmail', status);
  return NextResponse.redirect(url);
}

function buildPopupResponse(request: NextRequest, status: string): NextResponse {
  const origin = new URL(request.url).origin;
  const html = `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8" />
    <title>Gmail Link</title>
  </head>
  <body>
    <script>
      (function () {
        const result = { type: '${GMAIL_OAUTH_RESULT_EVENT}', status: ${JSON.stringify(status)} };
        try {
          if (typeof BroadcastChannel === 'function') {
            const channel = new BroadcastChannel(result.type);
            channel.postMessage(result);
            channel.close();
          } else if (window.opener && !window.opener.closed) {
            window.opener.postMessage(result, ${JSON.stringify(origin)});
          }
        } finally {
          window.close();
          setTimeout(function () {
            document.body.textContent = '플래너로 돌아가 이 창을 닫아도 됩니다.';
          }, 150);
        }
      })();
    </script>
  </body>
</html>`;

  return new NextResponse(html, {
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/html; charset=utf-8',
    },
  });
}

function createCompletionResponse(request: NextRequest, mode: GmailOAuthMode, status: string, ticket?: string): NextResponse {
  if (typeof mode === 'object') {
    const local = new URL(`http://127.0.0.1:${mode.port}/gmail/complete`);
    local.searchParams.set('challenge', mode.challenge);
    local.searchParams.set('status', status);
    if (ticket) local.searchParams.set('ticket', ticket);
    return NextResponse.redirect(local, { headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  }
  return mode === 'popup' ? buildPopupResponse(request, status) : redirectHome(request, status);
}

export async function GET(request: NextRequest) {
  const config = getGmailConfig(request);
  if (!config) {
    return NextResponse.json(
      { error: 'Gmail integration is not configured on the server.' },
      { status: 500 }
    );
  }

  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state') ?? undefined;
  const error = request.nextUrl.searchParams.get('error');
  const expectedState = request.cookies.get(GMAIL_OAUTH_STATE_COOKIE)?.value;
  const mode = readOAuthMode(request);
  const finish = (status: string, ticket?: string) => {
    const response = createCompletionResponse(request, mode, status, ticket);
    clearOAuthModeCookie(response, request);
    clearOAuthStateCookie(response, request);
    return response;
  };

  if (error) {
    return finish('denied');
  }

  if (!validateOAuthState(expectedState, state) || !code) {
    return finish('invalid');
  }

  try {
    const tokens = await exchangeAuthorizationCode(config, code);
    if (!tokens.refresh_token) {
      throw new Error('Google did not return a refresh token');
    }

    const profile = await fetchGmailProfile(tokens.access_token);
    if (!profile.emailAddress) {
      throw new Error('Unable to resolve Gmail address');
    }

    const grant = { emailAddress: profile.emailAddress, refreshToken: tokens.refresh_token };
    if (typeof mode === 'object') {
      return finish('linked', createDesktopGrantTicket(grant, mode.challenge, config.cookieSecret));
    }

    const mergedCollection = mergeGrantIntoCollection(readGrantCollection(request, config.cookieSecret), grant);
    const response = finish('linked');
    writeGrantCookie(response, request, config, mergedCollection);
    return response;
  } catch {
    return finish('error');
  }
}
