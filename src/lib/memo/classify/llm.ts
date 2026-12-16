import { Category, Priority } from '../types';

import { CATEGORY_VALUES, isCategory } from '../../constants';
import { isPlannerKind, PLANNER_KINDS, type PlannerKind } from '../planner';

export interface LLMClassifyResult {
  category: Category;
  priority: Priority;
  tags: string[];
  folder?: string;
  subTasks?: string[];
  cleanContent: string;
  plannerKind?: PlannerKind;
}

export interface LLMClassifyRequest {
  input: string;
  today: string;
  dayOfWeek: string;
  context?: {
    forcedCategory?: Category;
    forcedFolder?: string;
  };
}

const MODEL_CANDIDATES = ['gemini-3.5-flash-lite', 'gemini-3.6-flash'] as const;
const CLASSIFY_TIMEOUT_MS = 6000;
const PRIORITY_VALUES: Priority[] = ['High', 'Medium', 'Low'];
const CLASSIFICATION_SCHEMA = {
  type: 'object',
  properties: {
    category: { type: 'string', enum: CATEGORY_VALUES },
    priority: { type: 'string', enum: PRIORITY_VALUES },
    tags: { type: 'array', items: { type: 'string' } },
    folder: { type: 'string' },
    subTasks: { type: 'array', items: { type: 'string' } },
    cleanContent: { type: 'string' },
    plannerKind: { type: 'string', enum: PLANNER_KINDS },
  },
  required: ['category', 'priority', 'tags', 'subTasks', 'cleanContent'],
};

export function isLLMClassifierConfigured(): boolean {
  if (process.env.NODE_ENV === 'test' && !process.env.GEMINI_API_KEY) {
    return false;
  }

  if (typeof window !== 'undefined') {
    return true;
  }

  return Boolean(process.env.GEMINI_API_KEY);
}

function isPriority(value: unknown): value is Priority {
  return PRIORITY_VALUES.includes(value as Priority);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function parseClassification(value: unknown): LLMClassifyResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid classification response');
  }
  const { category, priority, tags, folder, subTasks, cleanContent, plannerKind } = value as Record<string, unknown>;
  if (
    !isCategory(category) ||
    !isPriority(priority) ||
    !isStringArray(tags) ||
    (subTasks !== undefined && !isStringArray(subTasks)) ||
    (folder !== undefined && typeof folder !== 'string') ||
    typeof cleanContent !== 'string' ||
    !cleanContent.trim()
  ) {
    throw new Error('Invalid classification response');
  }

  return {
    category,
    priority,
    tags: tags.map((tag) => tag.trim()).filter(Boolean),
    folder: folder?.trim() || undefined,
    subTasks: subTasks?.map((task) => task.trim()).filter(Boolean) ?? [],
    cleanContent: cleanContent.trim(),
    ...(isPlannerKind(plannerKind) ? { plannerKind } : {}),
  };
}

async function classifyViaAppRoute(request: LLMClassifyRequest): Promise<LLMClassifyResult> {
  const response = await fetch('/api/classify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    throw new Error('LLM classification request failed');
  }

  return parseClassification(await response.json());
}

export async function classifyWithLLM(
  input: string,
  today: string,
  dayOfWeek: string,
  context?: { forcedCategory?: Category; forcedFolder?: string }
): Promise<LLMClassifyResult> {
  const request: LLMClassifyRequest = { input, today, dayOfWeek, context };

  if (typeof window !== 'undefined') {
    return classifyViaAppRoute(request);
  }

  return classifyWithGemini(request);
}

export async function classifyWithGemini({
  input,
  today,
  dayOfWeek,
  context,
}: LLMClassifyRequest): Promise<LLMClassifyResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not set');
  }

  const forcedCategory = context?.forcedCategory ? `Forced category: ${context.forcedCategory}.` : '';
  const forcedFolder = context?.forcedFolder ? `Forced folder: ${context.forcedFolder}.` : '';

  const systemPrompt = [
    'You are a memo classifier for a personal planner app.',
    'Return JSON only. No markdown. No extra text.',
    'JSON keys: category, priority, tags, folder, subTasks, cleanContent.',
    `category must be one of ${CATEGORY_VALUES.join(', ')}.`,
    'priority must be one of High, Medium, Low.',
    'tags and subTasks must be string arrays.',
    'cleanContent must remove date/time words from the original sentence.',
    'Preserve original line breaks in cleanContent. Do not compress multiline input into one line.',
    'Do not classify as GAME_DESIGN from broad words like game, 게임, 게임개발자, developer, 개발자 alone.',
    'Use GAME_DESIGN only for game design mechanics, player behavior, game systems, balance, reward loops, difficulty, tutorials, or design notes.',
    'Use TODO for tasks and appointments. Use VAULT for learning notes and other reference material. Use THOUGHT for reflections and ideas.',
    'Suggest plannerKind: task for an action or deadline, appointment for an event, note for a record or idea. Omit plannerKind when unclear. A mentioned date is not by itself a task.',
    forcedCategory,
    forcedFolder,
  ]
    .filter(Boolean)
    .join('\n');

  const requestBody = JSON.stringify({
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: `Today is ${today} (${dayOfWeek}). Input: "${input}"` }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseJsonSchema: CLASSIFICATION_SCHEMA,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
    },
  });
  const signal = AbortSignal.timeout(CLASSIFY_TIMEOUT_MS);

  for (const model of MODEL_CANDIDATES) {
    try {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: requestBody,
        signal,
      });

      if (!response.ok) {
        console.warn(`[Classify] Gemini request failed on ${model}: HTTP ${response.status}`);
        if (response.status === 404 || response.status === 429 || response.status >= 500) {
          continue;
        }
        break;
      }

      const payload = await response.json();
      const candidate = payload?.candidates?.[0];
      if (payload?.promptFeedback?.blockReason) {
        break;
      }
      if (candidate?.finishReason === 'MAX_TOKENS') {
        continue;
      }
      if (candidate?.finishReason && candidate.finishReason !== 'STOP') {
        break;
      }

      const parts = candidate?.content?.parts;
      const rawText = Array.isArray(parts)
        ? parts.map((part) => !part?.thought && typeof part?.text === 'string' ? part.text : '').join('')
        : '';
      return parseClassification(JSON.parse(rawText));
    } catch {
      if (signal.aborted) {
        console.warn('[Classify] Gemini request timed out');
        break;
      }
      console.warn(`[Classify] Gemini request or response invalid on ${model}`);
    }
  }

  throw new Error('LLM Classification failed');
}
