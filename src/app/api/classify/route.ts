import { NextRequest, NextResponse } from 'next/server';
import { captureTagCandidates, classifyWithGemini, MAX_CAPTURE_TAGS, type CaptureContext, type LLMClassifyRequest } from '@/lib/memo/classify/llm';
import { isCategory } from '@/lib/constants';
import { isPlannerDate, isPlannerKind, isPlannerTime } from '@/lib/memo/planner';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

const MAX_INPUT_LENGTH = 5000;

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function toOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function parseCaptureContext(value: unknown): CaptureContext | null {
  if (!isObject(value)) return null;
  const { localTime, timeZone, existingNoteTags, forcedKind } = value;
  if (!isPlannerTime(localTime) || typeof timeZone !== 'string' || timeZone.length > 64 || !timeZone ||
      !Array.isArray(existingNoteTags) || existingNoteTags.length > MAX_CAPTURE_TAGS ||
      (forcedKind !== undefined && !isPlannerKind(forcedKind))) return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone });
  } catch {
    return null;
  }
  return { localTime, timeZone, existingNoteTags: captureTagCandidates(existingNoteTags), forcedKind };
}

function parseClassifyRequest(body: unknown): LLMClassifyRequest | null {
  if (!isObject(body)) return null;

  const input = toOptionalString(body.input);
  const today = toOptionalString(body.today);
  const dayOfWeek = toOptionalString(body.dayOfWeek);
  if (!input || !today || !dayOfWeek || input.length > MAX_INPUT_LENGTH) {
    return null;
  }

  const providedContext = isObject(body.context) ? body.context : undefined;
  const forcedCategory = toOptionalString(providedContext?.forcedCategory);
  const capture = providedContext?.capture === undefined ? undefined : parseCaptureContext(providedContext.capture);
  if (capture === null || (capture && !isPlannerDate(today))) return null;
  const context = providedContext
    ? {
        forcedCategory: isCategory(forcedCategory) ? forcedCategory : undefined,
        forcedFolder: toOptionalString(providedContext.forcedFolder),
        ...(capture ? { capture } : {}),
      }
    : undefined;

  return {
    input,
    today,
    dayOfWeek,
    context,
  };
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as unknown;
  const classifyRequest = parseClassifyRequest(body);

  if (!classifyRequest) {
    return NextResponse.json({ error: 'Invalid classification payload.' }, { status: 400 });
  }

  try {
    const result = await classifyWithGemini(classifyRequest);
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[Classify API] Gemini classification failed:', error);
    return NextResponse.json({ error: 'Classification failed.' }, { status: 502 });
  }
}
