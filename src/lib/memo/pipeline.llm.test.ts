import { beforeEach, describe, expect, it, vi } from 'vitest';

const { classifyWithLLMMock } = vi.hoisted(() => ({
  classifyWithLLMMock: vi.fn(),
}));

vi.mock('./classify/llm', () => ({
  classifyWithLLM: classifyWithLLMMock,
  isLLMClassifierConfigured: () => true,
}));

import { processMemo } from './pipeline';

describe('memo pipeline LLM cleanup', () => {
  beforeEach(() => {
    classifyWithLLMMock.mockReset();
  });

  it('does not let a flattened LLM cleanContent remove user line breaks', async () => {
    classifyWithLLMMock.mockResolvedValue({
      category: 'THOUGHT',
      priority: 'Medium',
      tags: [],
      cleanContent: '첫 번째 줄 두 번째 줄',
    });

    const result = await processMemo('첫 번째 줄\n두 번째 줄');

    expect(classifyWithLLMMock).toHaveBeenCalled();
    expect(result.cleanContent).toBe('첫 번째 줄\n두 번째 줄');
  });

  it('still classifies and preserves the memo when Gemini is unavailable', async () => {
    classifyWithLLMMock.mockRejectedValueOnce(new Error('LLM Classification failed'));

    const result = await processMemo('첫 번째 줄\n두 번째 줄');
    expect(classifyWithLLMMock).toHaveBeenCalledOnce();
    expect(result.category).toBe('THOUGHT');
    expect(result.cleanContent).toBe('첫 번째 줄\n두 번째 줄');
    expect(result.reasons).not.toContain('LLM fallback used');
  });
});
