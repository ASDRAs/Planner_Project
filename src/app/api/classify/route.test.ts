// @vitest-environment node

import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const ORIGINAL_GEMINI_API_KEY = process.env.GEMINI_API_KEY;

function restoreGeminiApiKey(): void {
  if (typeof ORIGINAL_GEMINI_API_KEY === 'undefined') {
    delete process.env.GEMINI_API_KEY;
    return;
  }

  process.env.GEMINI_API_KEY = ORIGINAL_GEMINI_API_KEY;
}

function createRequest(body: unknown) {
  return new NextRequest('https://planner.test/api/classify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('/api/classify', () => {
  afterEach(() => {
    restoreGeminiApiKey();
    vi.unstubAllGlobals();
  });

  it('rejects invalid payloads before calling Gemini', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await POST(createRequest({ input: '' }));

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('calls Gemini with the server-only GEMINI_API_KEY', async () => {
    process.env.GEMINI_API_KEY = 'server-only-key';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    category: 'TODO',
                    priority: 'High',
                    tags: ['수업'],
                    subTasks: ['과제 제출'],
                    cleanContent: '과제 제출',
                  }),
                },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const response = await POST(createRequest({
      input: '내일 과제 제출',
      today: '2026-04-30',
      dayOfWeek: '목요일',
    }));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(new URL(url).search).toBe('');
    expect(new Headers(options.headers).get('x-goog-api-key')).toBe('server-only-key');
    expect(payload).toMatchObject({
      category: 'TODO',
      priority: 'High',
      cleanContent: '과제 제출',
    });
  });

  it('returns only existing note tags with their saved spelling and normalizes capture dates', async () => {
    process.env.GEMINI_API_KEY = 'server-only-key';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({
        category: 'VAULT', priority: 'Medium', tags: ['ai', '만든태그'], cleanContent: '모델 평가 메모', plannerKind: 'note',
        capture: { dates: ['2026-12-16', '2026-12-16'], time: '', dateRole: 'record' },
      }) }] } }] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const response = await POST(createRequest({
      input: '오늘 모델 평가 메모', today: '2026-12-16', dayOfWeek: '수요일',
      context: { capture: { localTime: '13:40', timeZone: 'Asia/Seoul', existingNoteTags: ['AI', 'ai', '회의'] } },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      plannerKind: 'note', tags: ['AI'], capture: { dates: ['2026-12-16'], time: '', dateRole: 'record' },
    });
    const requestPayload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(JSON.parse(requestPayload.contents[0].parts[0].text)).toMatchObject({
      timeZone: 'Asia/Seoul', existingNoteTags: ['AI', '회의'], input: '오늘 모델 평가 메모',
    });
  });

  it('rejects impossible capture dates and times from Gemini', async () => {
    process.env.GEMINI_API_KEY = 'server-only-key';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({
        category: 'TODO', priority: 'Medium', tags: [], cleanContent: '수업', plannerKind: 'appointment',
        capture: { dates: ['2026-02-30'], time: '25:00', dateRole: 'scheduled' },
      }) }] } }] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const response = await POST(createRequest({
      input: '수업', today: '2026-12-16', dayOfWeek: '수요일',
      context: { capture: { localTime: '13:40', timeZone: 'Asia/Seoul', existingNoteTags: [] } },
    }));
    expect(response.status).toBe(502);
  });
});
