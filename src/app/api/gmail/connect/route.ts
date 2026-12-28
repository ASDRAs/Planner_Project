import { NextRequest, NextResponse } from 'next/server';
import {
  buildGmailAuthorizationUrl,
  createOAuthState,
  getGmailConfig,
  parseGmailDesktopFlow,
  setOAuthModeCookie,
  setOAuthStateCookie,
} from '@/lib/gmail/server';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const config = getGmailConfig(request);
  if (!config) {
    return NextResponse.json(
      { error: 'Gmail integration is not configured on the server.' },
      { status: 500 }
    );
  }

  const params = request.nextUrl.searchParams;
  const desktop = parseGmailDesktopFlow(params.get('desktopPort'), params.get('desktopChallenge'));
  if ((params.has('desktopPort') || params.has('desktopChallenge')) && !desktop) {
    return NextResponse.json({ error: 'Invalid desktop link request.' }, { status: 400 });
  }

  const state = createOAuthState();
  const response = NextResponse.redirect(buildGmailAuthorizationUrl(config, state));
  const mode = desktop ?? (params.get('popup') === '1' ? 'popup' : 'redirect');
  setOAuthModeCookie(response, request, mode);
  setOAuthStateCookie(response, request, state);
  return response;
}
