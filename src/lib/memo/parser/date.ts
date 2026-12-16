import { ParseContext, DateParseResult } from '../types';
import { getLocalDateString, getRelativeDateString } from '../../dateUtils';

const MONDAY_FIRST_WEEKDAYS = '월화수목금토일';

function normalizeInlineWhitespacePreservingLineBreaks(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

export function parseDateExpressions(input: string, context: ParseContext): DateParseResult {
  const { today, now } = context;
  const year = now.getFullYear();
  let cleanedText = input;
  const targetDates: string[] = [];
  const matchedPatterns: string[] = [];

  const addMonthDay = (monthText: string, dayText: string, matchedText: string) => {
    const month = Number.parseInt(monthText, 10);
    const day = Number.parseInt(dayText, 10);
    if (!Number.isInteger(month) || !Number.isInteger(day)) return false;

    const candidate = new Date(year, month - 1, day);
    const isValid =
      candidate.getFullYear() === year &&
      candidate.getMonth() === month - 1 &&
      candidate.getDate() === day;

    if (!isValid) return false;

    targetDates.push(getLocalDateString(candidate));
    matchedPatterns.push(matchedText.trim());
    return true;
  };

  const removeMatchedDate = (
    fullMatch: string,
    prefix: string,
    monthText: string,
    dayText: string
  ) => {
    const matchedText = fullMatch.slice(prefix.length);
    return addMonthDay(monthText, dayText, matchedText) ? prefix : fullMatch;
  };

  // 1. Relative Dates (오늘, 내일, 모레)
  const relativePatterns: Record<string, number> = {
    '오늘': 0,
    '내일': 1,
    '모레': 2,
  };

  for (const [pattern, offset] of Object.entries(relativePatterns)) {
    const regex = new RegExp(`(^|[\\s([{:,])(${pattern})(까지|부터|에는|에|은|는)?(?=$|[\\s)\\]}.,:!?])`, 'g');
    let matched = false;
    cleanedText = cleanedText.replace(regex, (_full, prefix) => {
      matched = true;
      return prefix;
    });

    if (matched) {
      targetDates.push(getRelativeDateString(offset, now));
      matchedPatterns.push(pattern);
      cleanedText = cleanedText.trim();
    }
  }

  // 2. Week-qualified weekdays and lists (다음 주 월화수, 이번주 금요일).
  // The right boundary keeps a weekday character at the start of a word such as 수업 intact.
  const weekRegex = /(^|[\s([{:,])(이번|다음)[ \t]*주[ \t]*([월화수목금토일](?:요일)?(?:[ \t]*(?:[,·][ \t]*)?[월화수목금토일](?:요일)?)*)(?:까지|부터|에는|에|은|는)?(?=$|[\s)\]}.,:!?])/g;
  const daysSinceMonday = (now.getDay() + 6) % 7;
  cleanedText = cleanedText.replace(weekRegex, (full, prefix, week, dayList) => {
    const mondayOffset = (week === '다음' ? 7 : 0) - daysSinceMonday;
    const weekdays = dayList.match(/[월화수목금토일](?:요일)?/g) ?? [];
    for (const weekday of weekdays) {
      const dayIndex = MONDAY_FIRST_WEEKDAYS.indexOf(weekday[0]);
      targetDates.push(getRelativeDateString(mondayOffset + dayIndex, now));
    }
    matchedPatterns.push(full.slice(prefix.length));
    return prefix;
  }).trim();

  // 3. Absolute dates (MM/DD, M월 D일, M.D.)
  // 6월 15일, 6월 15, 4/17, 10.20.
  const absRegex = /(^|[\s([{:,])(\d{1,2})\s*(월|\/)\s*(\d{1,2})(?:\s*일)?(?=$|[\s)\]}.,:!?])/g;
  cleanedText = cleanedText.replace(absRegex, (full, prefix, monthText, _separator, dayText) =>
    removeMatchedDate(full, prefix, monthText, dayText)
  );

  // Dot shorthand requires a trailing dot so IPs/versions like 8.8.8.8 or v1.2.3 are not treated as dates.
  const dottedAbsRegex = /(^|[\s([{:,])(\d{1,2})\s*\.\s*(\d{1,2})\.(?=$|[^\d.])/g;
  cleanedText = cleanedText.replace(dottedAbsRegex, (full, prefix, monthText, dayText) =>
    removeMatchedDate(full, prefix, monthText, dayText)
  );

  // 4. ISO-ish dates (YYYY-MM-DD)
  const isoRegex = /(^|[\s([{:,])(\d{4})-(\d{2})-(\d{2})(?=$|[\s)\]}.,:!?])/g;
  cleanedText = cleanedText.replace(isoRegex, (full, prefix, y, m, d) => {
    const yearNumber = Number.parseInt(y, 10);
    const monthNumber = Number.parseInt(m, 10);
    const dayNumber = Number.parseInt(d, 10);
    const candidate = new Date(yearNumber, monthNumber - 1, dayNumber);
    const isValid =
      candidate.getFullYear() === yearNumber &&
      candidate.getMonth() === monthNumber - 1 &&
      candidate.getDate() === dayNumber;

    if (!isValid) return full;

    targetDates.push(`${y}-${m}-${d}`);
    matchedPatterns.push(full.slice(prefix.length).trim());
    return prefix;
  });

  // Fallback to today if no date found
  if (targetDates.length === 0) {
    targetDates.push(today);
  }

  // Final cleanup of extra inline spaces without flattening user-entered line breaks.
  cleanedText = normalizeInlineWhitespacePreservingLineBreaks(cleanedText);

  return {
    targetDates: [...new Set(targetDates)].sort(),
    cleanedText,
    matchedPatterns
  };
}
