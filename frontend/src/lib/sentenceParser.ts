/** Frontend sentence parser — mirrors the backend EMO:...|JP:...|EN:... format. */

export interface ParsedSentence {
  emotion: string;
  japanese: string;
  english: string;
}

/**
 * Parse a single line in the format: EMO:happy|JP:こんにちは！|EN:Hello!
 * Returns null if the line doesn't match the expected format.
 */
export function parseSentence(line: string): ParsedSentence | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("EMO:")) return null;

  const parts: Record<string, string> = {};
  for (const segment of trimmed.split("|")) {
    const colonIdx = segment.indexOf(":");
    if (colonIdx === -1) continue;
    const key = segment.slice(0, colonIdx).trim();
    const value = segment.slice(colonIdx + 1).trim();
    parts[key] = value;
  }

  if (parts.EMO && parts.JP && parts.EN) {
    return { emotion: parts.EMO, japanese: parts.JP, english: parts.EN };
  }
  return null;
}

/** Parse a multi-line chunk into an array of parsed sentences. */
export function parseStream(chunk: string): ParsedSentence[] {
  const results: ParsedSentence[] = [];
  for (const line of chunk.split("\n")) {
    const parsed = parseSentence(line);
    if (parsed) results.push(parsed);
  }
  return results;
}
