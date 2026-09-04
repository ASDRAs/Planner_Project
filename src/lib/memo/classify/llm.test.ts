// @vitest-environment node

import { afterEach, describe, expect, it } from 'vitest';
import { isLLMClassifierConfigured } from './llm';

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
