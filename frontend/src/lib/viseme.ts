/**
 * Viseme utilities — Japanese kana → vowel mapping for VRM lip sync.
 *
 * Extracts a vowel timeline from Japanese text so the VRM avatar can
 * shape its mouth (A, I, U, E, O) in sync with TTS audio.
 *
 * All processing is client-side and adds zero latency to the pipeline.
 * The JP text arrives in the `sentence` WebSocket message before audio,
 * so vowels can be pre-computed. Timing is derived from the AudioBuffer
 * duration when playback starts.
 */

// ── Types ─────────────────────────────────────────────────────────────────────

export interface VisemeKeyframe {
  /** Viseme name: "A" | "I" | "U" | "E" | "O" | "N" (neutral). */
  viseme: string;
  /** Start time in seconds from audio start. */
  startTime: number;
}

export interface VisemeTimeline {
  keyframes: VisemeKeyframe[];
  /** Total audio duration in seconds. */
  duration: number;
}

// ── Kana → Vowel Mapping ─────────────────────────────────────────────────────

/**
 * Full hiragana + katakana to vowel mapping.
 * Each kana maps to its row's vowel: a, i, u, e, o.
 * Special: ん → N (neutral), っ → Q (pause), ー → extend previous.
 */
const KANA_VOWEL: Record<string, string> = {
  // ── Hiragana a-row ──
  "あ": "A", "か": "A", "が": "A", "さ": "A", "ざ": "A",
  "た": "A", "だ": "A", "な": "A", "は": "A", "ば": "A",
  "ぱ": "A", "ま": "A", "や": "A", "ら": "A", "わ": "A",
  // ── Hiragana i-row ──
  "い": "I", "き": "I", "ぎ": "I", "し": "I", "じ": "I",
  "ち": "I", "ぢ": "I", "に": "I", "ひ": "I", "び": "I",
  "ぴ": "I", "み": "I", "り": "I",
  // ── Hiragana u-row ──
  "う": "U", "く": "U", "ぐ": "U", "す": "U", "ず": "U",
  "つ": "U", "づ": "U", "ぬ": "U", "ふ": "U", "ぶ": "U",
  "ぷ": "U", "む": "U", "ゆ": "U", "る": "U",
  // ── Hiragana e-row ──
  "え": "E", "け": "E", "げ": "E", "せ": "E", "ぜ": "E",
  "て": "E", "で": "E", "ね": "E", "へ": "E", "べ": "E",
  "ぺ": "E", "め": "E", "れ": "E",
  // ── Hiragana o-row ──
  "お": "O", "こ": "O", "ご": "O", "そ": "O", "ぞ": "O",
  "と": "O", "ど": "O", "の": "O", "ほ": "O", "ぼ": "O",
  "ぽ": "O", "も": "O", "よ": "O", "ろ": "O", "を": "O",
  // ── Small kana ──
  "ゃ": "A", "ぃ": "I", "ゅ": "U", "ぇ": "E", "ょ": "O",
  "ぁ": "A", "ぅ": "U", "ぉ": "O",
  // ── Special ──
  "ん": "N",  // nasal — neutral mouth
  "っ": "Q",  // geminate consonant — pause, use next vowel
  "ー": "-",  // vowel extension — keep previous shape
  // ── Katakana a-row ──
  "ア": "A", "カ": "A", "ガ": "A", "サ": "A", "ザ": "A",
  "タ": "A", "ダ": "A", "ナ": "A", "ハ": "A", "バ": "A",
  "パ": "A", "マ": "A", "ヤ": "A", "ラ": "A", "ワ": "A",
  // ── Katakana i-row ──
  "イ": "I", "キ": "I", "ギ": "I", "シ": "I", "ジ": "I",
  "チ": "I", "ヂ": "I", "ニ": "I", "ヒ": "I", "ビ": "I",
  "ピ": "I", "ミ": "I", "リ": "I",
  // ── Katakana u-row ──
  "ウ": "U", "ク": "U", "グ": "U", "ス": "U", "ズ": "U",
  "ツ": "U", "ヅ": "U", "ヌ": "U", "フ": "U", "ブ": "U",
  "プ": "U", "ム": "U", "ユ": "U", "ル": "U",
  // ── Katakana e-row ──
  "エ": "E", "ケ": "E", "ゲ": "E", "セ": "E", "ゼ": "E",
  "テ": "E", "デ": "E", "ネ": "E", "ヘ": "E", "ベ": "E",
  "ペ": "E", "メ": "E", "レ": "E",
  // ── Katakana o-row ──
  "オ": "O", "コ": "O", "ゴ": "O", "ソ": "O", "ゾ": "O",
  "ト": "O", "ド": "O", "ノ": "O", "ホ": "O", "ボ": "O",
  "ポ": "O", "モ": "O", "ヨ": "O", "ロ": "O", "ヲ": "O",
  // ── Katakana small ──
  "ャ": "A", "ィ": "I", "ュ": "U", "ェ": "E", "ョ": "O",
  "ァ": "A", "ゥ": "U", "ォ": "O",
  // ── Katakana special ──
  "ン": "N",
  "ッ": "Q",
  "ー": "-",
  "ヴ": "U",
};

// ── Functions ─────────────────────────────────────────────────────────────────

/**
 * Extract a vowel sequence from Japanese text.
 *
 * Returns an array of viseme names ("A", "I", "U", "E", "O", "N")
 * corresponding to each mora in the text. Non-kana characters are
 * skipped.
 */
export function extractVowels(text: string): string[] {
  const vowels: string[] = [];
  let previous = "A"; // default fallback for extension markers

  for (const char of text) {
    const mapped = KANA_VOWEL[char];
    if (!mapped) continue; // skip non-kana (kanji, romaji, punctuation, spaces)

    if (mapped === "-") {
      // ー: extend previous vowel
      vowels.push(previous);
    } else if (mapped === "Q") {
      // っ/ッ: geminate consonant — treat as brief pause of next vowel
      // We'll use neutral for the pause itself
      vowels.push("N");
    } else {
      vowels.push(mapped);
      previous = mapped;
    }
  }

  return vowels;
}

/**
 * Build a viseme timeline from a vowel sequence and audio duration.
 *
 * Distributes morae evenly across the audio duration (Japanese is
 * mora-timed, so this is a reasonable approximation).
 *
 * @param japaneseText - The Japanese text being spoken.
 * @param audioDurationSec - Total audio duration in seconds.
 * @returns Timeline with keyframes for each mora, or null if no vowels.
 */
export function buildVisemeTimeline(
  japaneseText: string,
  audioDurationSec: number,
): VisemeTimeline | null {
  const vowels = extractVowels(japaneseText);
  if (vowels.length === 0 || audioDurationSec <= 0) return null;

  const moraDuration = audioDurationSec / vowels.length;

  const keyframes: VisemeKeyframe[] = vowels.map((viseme, i) => ({
    viseme,
    startTime: i * moraDuration,
  }));

  return { keyframes, duration: audioDurationSec };
}

/**
 * Get the current viseme at a given elapsed time.
 *
 * @returns The viseme name to apply, or "N" for neutral if timeline is empty.
 */
export function getCurrentViseme(
  timeline: VisemeTimeline,
  elapsedSec: number,
): string {
  let current = "N"; // default: neutral mouth

  for (const keyframe of timeline.keyframes) {
    if (elapsedSec >= keyframe.startTime) {
      current = keyframe.viseme;
    } else {
      break; // keyframes are sorted by time
    }
  }

  return current;
}
