import { useRef, useState, useCallback, useEffect } from "react";

// Web Speech API types (not in standard TS lib)
interface SpeechRecognitionEvent extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultList;
}

interface SpeechRecognitionResultList {
  readonly length: number;
  item(index: number): SpeechRecognitionResult;
  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  item(index: number): SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}

interface SpeechRecognitionAlternative {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface UseSpeechRecognitionReturn {
  /** Live transcript text (updates in real-time as you speak). */
  transcript: string;
  /** Whether the mic is currently listening. */
  isListening: boolean;
  /** Whether the browser supports SpeechRecognition. */
  isAvailable: boolean;
  /** Start listening (optional language code, defaults to auto-detect). */
  startListening: (language?: string) => void;
  /** Stop listening and return the final transcript. */
  stopListening: () => void;
  /** Clear the current transcript. */
  clearTranscript: () => void;
}

/**
 * Real-time speech recognition using the Web Speech API.
 *
 * Streams interim results into `transcript` as the user speaks.
 * The calling component can feed this into a text input for
 * manual review before sending.
 */
export function useSpeechRecognition(
  defaultLanguage: string = "",
): UseSpeechRecognitionReturn {
  const [transcript, setTranscript] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [isAvailable, setIsAvailable] = useState(true);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const clearTranscript = useCallback(() => {
    setTranscript("");
  }, []);

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, []);

  const startListening = useCallback(
    (language?: string) => {
      // Stop any existing session
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }

      const SpeechRecognition =
        (window as unknown as Record<string, unknown>).SpeechRecognition ||
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition;

      if (!SpeechRecognition) {
        setIsAvailable(false);
        return;
      }

      const recognition = new (
        SpeechRecognition as new () => SpeechRecognitionInstance
      )();

      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = language || defaultLanguage || "";

      let finalText = "";

      recognition.onresult = (event: SpeechRecognitionEvent) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result.isFinal) {
            finalText += result[0].transcript;
          } else {
            interim += result[0].transcript;
          }
        }
        // Show final + current interim
        setTranscript(finalText + interim);
      };

      recognition.onerror = (event: Event) => {
        console.error("[SpeechRecognition] Error:", (event as Event & { error?: string }).error);
      };

      recognition.onend = () => {
        // If still marked as listening, recognition ended unexpectedly
        // (e.g., silence timeout). Restart it.
        if (recognitionRef.current === recognition) {
          try {
            recognition.start();
          } catch {
            setIsListening(false);
            recognitionRef.current = null;
          }
        }
      };

      recognitionRef.current = recognition;
      setTranscript("");
      recognition.start();
      setIsListening(true);
    },
    [defaultLanguage],
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.onend = null; // Prevent restart
        recognitionRef.current.stop();
        recognitionRef.current = null;
      }
    };
  }, []);

  return {
    transcript,
    isListening,
    isAvailable,
    startListening,
    stopListening,
    clearTranscript,
  };
}
