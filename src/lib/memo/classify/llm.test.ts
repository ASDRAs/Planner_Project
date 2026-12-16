// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyWithGemini, isLLMClassifierConfigured } from './llm';

const ORIGINAL_GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const ORIGINAL_NEXT_PUBLIC_GEMINI_API_KEY = process.env.NEXT_PUBLIC_GEMINI_API_KEY;

function restoreEnvValue(key: string, value: string | undefined): void {
  if (typeof value === 'undefined') {
    delete process.env[key];
    return;
  }

  process.env[key] = value;
}

describe('isLLMClassifierConfigured', () => {
  afterEach(() => {
    restoreEnvValue('GEMINI_API_KEY', ORIGINAL_GEMINI_API_KEY);
    restoreEnvValue('NEXT_PUBLIC_GEMINI_API_KEY', ORIGINAL_NEXT_PUBLIC_GEMINI_API_KEY);
  });

  it('uses the server-only Gemini key in server runtime', () => {
    process.env.GEMINI_API_KEY = 'server-only-key';
    delete process.env.NEXT_PUBLIC_GEMINI_API_KEY;

    expect(isLLMClassifierConfigured()).toBe(true);
  });

  it('does not treat the public Gemini key as server configuration', () => {
    delete process.env.GEMINI_API_KEY;
    process.env.NEXT_PUBLIC_GEMINI_API_KEY = 'public-key';

    expect(isLLMClassifierConfigured()).toBe(false);
  });
});

describe('classifyWithGemini', () => {
  const request = { input: '회의 준비', today: '2026-12-13', dayOfWeek: 'Sun' };
  const classification = {
    category: 'TODO',
    priority: 'Medium',
    tags: ['회의'],
    subTasks: [],
    cleanContent: '회의 준비',
  };
  const fetchMock = vi.fn<typeof fetch>();

  function geminiResponse(classificationText: string): Response {
    return Response.json({
      candidates: [{
        finishReason: 'STOP',
        content: { parts: [{ thought: true, text: 'reasoning' }, { text: classificationText }] },
      }],
    });
  }

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('uses the primary model and sends the API key only in the header', async () => {
    fetchMock.mockResolvedValueOnce(geminiResponse(JSON.stringify(classification)));

    await expect(classifyWithGemini(request)).resolves.toEqual(classification);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('test-key');
    expect(JSON.parse(String(init?.body)).generationConfig).toMatchObject({
      responseMimeType: 'application/json',
      responseJsonSchema: {
        properties: { category: { enum: ['GAME_DESIGN', 'VAULT', 'THOUGHT', 'TODO'] } },
        required: ['category', 'priority', 'tags', 'subTasks', 'cleanContent'],
      },
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
    });
  });

  it.each([404, 429, 503])('tries the secondary model when the primary returns %i', async (status) => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(geminiResponse(JSON.stringify(classification)));

    await expect(classifyWithGemini(request)).resolves.toEqual(classification);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain('/gemini-3.6-flash:generateContent');
    expect(fetchMock.mock.calls[1][1]?.signal).toBe(fetchMock.mock.calls[0][1]?.signal);
  });

  it.each([400, 401, 403])('stops on HTTP %i so the rule-based fallback can run', async (status) => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));

    await expect(classifyWithGemini(request)).rejects.toThrow('LLM Classification failed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid JSON and unknown enum values instead of inventing a classification', async () => {
    fetchMock
      .mockResolvedValueOnce(geminiResponse('{'))
      .mockResolvedValueOnce(geminiResponse(JSON.stringify({ ...classification, category: 'UNKNOWN' })));

    await expect(classifyWithGemini(request)).rejects.toThrow('LLM Classification failed');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not send a blocked prompt to the secondary model', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ promptFeedback: { blockReason: 'SAFETY' } }));

    await expect(classifyWithGemini(request)).rejects.toThrow('LLM Classification failed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not start a second request after the shared deadline expires', async () => {
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    fetchMock.mockImplementationOnce(() => {
      deadline.abort();
      return Promise.reject(deadline.signal.reason);
    });

    await expect(classifyWithGemini(request)).rejects.toThrow('LLM Classification failed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
