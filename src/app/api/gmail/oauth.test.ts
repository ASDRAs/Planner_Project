// @vitest-environment node
import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as connect } from './connect/route';
import { GET as callback } from './callback/route';
import { POST as finalizeDesktop } from './desktop/route';
import {
  createDesktopGrantTicket,
  decryptGrantCollectionPayload,
  encryptGrantPayload,
  GMAIL_GRANT_COOKIE,
  GMAIL_OAUTH_MODE_COOKIE,
  GMAIL_OAUTH_STATE_COOKIE,
  readDesktopGrantTicket,
} from '@/lib/gmail/server';

const origin = 'https://planner.test';
const secret = 'test-only-gmail-cookie-secret';
const verifier = 'a'.repeat(64);
const challenge = createHash('sha256').update(verifier).digest('hex');
const newGrant = { emailAddress: 'new@example.test', refreshToken: 'new-test-refresh-token' };

function returnFromGoogle(mode: string, state = 'expected-state', query = 'code=test-code') {
  return new NextRequest(`${origin}/api/gmail/callback?state=${state}&${query}`, {
    headers: { Cookie: `${GMAIL_OAUTH_MODE_COOKIE}=${mode}; ${GMAIL_OAUTH_STATE_COOKIE}=expected-state` },
  });
}

describe('Gmail browser sign-in', () => {
  beforeEach(() => {
    vi.stubEnv('GOOGLE_GMAIL_CLIENT_ID', 'test-client');
    vi.stubEnv('GOOGLE_GMAIL_CLIENT_SECRET', 'test-secret');
    vi.stubEnv('GOOGLE_GMAIL_REDIRECT_URI', `${origin}/api/gmail/callback`);
    vi.stubEnv('GMAIL_COOKIE_SECRET', secret);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('keeps the Google redirect URI fixed and accepts only a valid local return port', async () => {
    const invalid = await connect(new NextRequest(`${origin}/api/gmail/connect?desktopPort=80&desktopChallenge=${challenge}`));
    expect(invalid.status).toBe(400);

    const response = await connect(new NextRequest(`${origin}/api/gmail/connect?desktopPort=45123&desktopChallenge=${challenge}`));
    const authorizer = new URL(response.headers.get('location')!);
    expect(authorizer.origin).toBe('https://accounts.google.com');
    expect(authorizer.searchParams.get('redirect_uri')).toBe(`${origin}/api/gmail/callback`);
    expect(response.cookies.get(GMAIL_OAUTH_MODE_COOKIE)?.value).toBe(`desktop:45123:${challenge}`);
    expect(response.cookies.get(GMAIL_OAUTH_STATE_COOKIE)?.httpOnly).toBe(true);
  });

  it('returns the desktop grant to the initiating window and preserves its existing accounts', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ access_token: 'test-access-token', refresh_token: newGrant.refreshToken }))
      .mockResolvedValueOnce(Response.json({ emailAddress: newGrant.emailAddress }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await callback(returnFromGoogle(`desktop:45123:${challenge}`));
    const address = new URL(response.headers.get('location')!);
    expect(address.origin).toBe('http://127.0.0.1:45123');
    expect(address.searchParams.get('status')).toBe('linked');
    expect(address.toString()).not.toContain(newGrant.refreshToken);
    expect(response.cookies.get(GMAIL_GRANT_COOKIE)).toBeUndefined();

    const existing = { emailAddress: 'existing@example.test', refreshToken: 'existing-test-refresh-token' };
    const complete = (proof: string, caller = origin) => finalizeDesktop(new NextRequest(`${origin}/api/gmail/desktop`, {
      method: 'POST',
      headers: { Origin: caller, Cookie: `${GMAIL_GRANT_COOKIE}=${encryptGrantPayload(existing, secret)}` },
      body: JSON.stringify({ ticket: address.searchParams.get('ticket'), verifier: proof }),
    }));
    expect((await complete('b'.repeat(64))).status).toBe(400);
    expect((await complete(verifier, 'https://other.test')).status).toBe(403);
    const result = await complete(verifier);
    expect(result.status).toBe(200);
    expect(result.cookies.get(GMAIL_GRANT_COOKIE)?.httpOnly).toBe(true);
    expect(decryptGrantCollectionPayload(result.cookies.get(GMAIL_GRANT_COOKIE)!.value, secret)).toEqual({
      activeEmailAddress: newGrant.emailAddress,
      grants: [existing, newGrant],
    });
  });

  it('expires desktop grants promptly and rejects invalid Google state', async () => {
    vi.useFakeTimers();
    const ticket = createDesktopGrantTicket(newGrant, challenge, secret);
    expect(readDesktopGrantTicket(ticket, verifier, secret)).toEqual(newGrant);
    vi.advanceTimersByTime(90_000);
    expect(readDesktopGrantTicket(ticket, verifier, secret)).toBeNull();

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await callback(returnFromGoogle(`desktop:45123:${challenge}`, 'wrong-state'));
    expect(new URL(response.headers.get('location')!).searchParams.get('status')).toBe('invalid');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports cancellation to the web popup without redirecting the main page', async () => {
    const response = await callback(returnFromGoogle('popup', 'expected-state', 'error=access_denied'));
    expect(await response.text()).toMatch(/planner-gmail-oauth-result.*denied/s);
    expect(response.headers.get('location')).toBeNull();
    expect(response.cookies.get(GMAIL_GRANT_COOKIE)).toBeUndefined();
  });
});
