import { NextRequest, NextResponse } from 'next/server';
import { getGmailConfig, mergeGrantIntoCollection, readDesktopGrantTicket, readGrantCollection, writeGrantCookie } from '@/lib/gmail/server';

export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  }

  const config = getGmailConfig(request);
  if (!config) return NextResponse.json({ error: 'Gmail integration is not configured.' }, { status: 500 });

  const body = await request.json().catch(() => null);
  const grant = readDesktopGrantTicket(body?.ticket, body?.verifier, config.cookieSecret);
  if (!grant) return NextResponse.json({ error: 'Invalid or expired desktop link.' }, { status: 400 });

  const collection = mergeGrantIntoCollection(readGrantCollection(request, config.cookieSecret), grant);
  const response = NextResponse.json({ linked: true }, { headers: { 'Cache-Control': 'no-store' } });
  writeGrantCookie(response, request, config, collection);
  return response;
}
