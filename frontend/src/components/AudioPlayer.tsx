import { useRef, useEffect, useCallback } from "react";

/**
 * AudioPlayer — queues and plays TTS audio chunks from the WebSocket.
 *
 * Receives base64-encoded WAV audio via the `audioChunk` prop,
 * decodes it, and plays it in sequence using the Web Audio API.
 * Also provides amplitude data for lip sync (VRM avatar mouth animation).
 *
 * Calls `onChunkStart(sequence)` when each audio chunk begins playback,
 * allowing the parent to sync chat text reveal and animation triggers
 * to the actual TTS audio timing.
 */

interface AudioPlayerProps {
  /** Base64-encoded WAV audio data. Each new chunk is queued for sequential playback. */
  audioChunk: string | null;
  /** Sequence number from the backend, linking this audio to its sentence. */
  audioSequence?: number;
  /** Callback with current amplitude (0-1) for lip sync. */
  onAmplitude?: (amplitude: number) => void;
  /** Callback fired when a chunk starts playing, with the backend sequence number. */
  onChunkStart?: (sequence: number) => void;
  /** Callback fired when audio actually starts playing, with the sequence number + decoded duration in seconds. */
  onPlaybackStart?: (sequence: number, duration: number) => void;
  /** Callback fired when all chunks have finished playing. */
  onQueueEmpty?: () => void;
}

export function AudioPlayer({ audioChunk, audioSequence, onAmplitude, onChunkStart, onPlaybackStart, onQueueEmpty }: AudioPlayerProps) {
  const audioContextRef = useRef<AudioContext | null>(null);
  const queueRef = useRef<string[]>([]);
  const sequenceQueueRef = useRef<number[]>([]); // Parallel array: sequence per chunk
  const isPlayingRef = useRef(false);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number>(0);
  const chunkCounterRef = useRef(0);

  /** Ref to the latest playNext — breaks the dependency cycle that causes double-enqueue. */
  const playNextRef = useRef<() => Promise<void>>();

  /** Pause between sentences (ms) for natural speech rhythm. */
  const INTER_SENTENCE_GAP_MS = 300;

  // Initialize AudioContext on first use
  const getAudioContext = useCallback(() => {
    if (!audioContextRef.current) {
      const ctx = new AudioContext();
      audioContextRef.current = ctx;

      // Create analyser for amplitude (lip sync)
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.connect(ctx.destination);
      analyserRef.current = analyser;
    }
    return audioContextRef.current;
  }, []);

  // Amplitude analysis loop for lip sync
  const startAmplitudeLoop = useCallback(() => {
    if (!analyserRef.current || !onAmplitude) return;

    const analyser = analyserRef.current;
    const dataArray = new Uint8Array(analyser.frequencyBinCount);

    const tick = () => {
      analyser.getByteFrequencyData(dataArray);
      // Calculate RMS amplitude
      let sum = 0;
      for (let i = 0; i < dataArray.length; i++) {
        sum += dataArray[i];
      }
      const avg = sum / dataArray.length / 255; // Normalize to 0-1
      onAmplitude(avg);
      animFrameRef.current = requestAnimationFrame(tick);
    };

    animFrameRef.current = requestAnimationFrame(tick);
  }, [onAmplitude]);

  const stopAmplitudeLoop = useCallback(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = 0;
    }
    onAmplitude?.(0);
  }, [onAmplitude]);

  // Process a single audio chunk from the queue
  const playNext = useCallback(async () => {
    if (queueRef.current.length === 0) {
      isPlayingRef.current = false;
      stopAmplitudeLoop();
      onQueueEmpty?.();
      return;
    }

    isPlayingRef.current = true;
    startAmplitudeLoop();

    const base64Audio = queueRef.current.shift()!;
    const sequence = sequenceQueueRef.current.shift()!;
    const ctx = getAudioContext();
    const chunkIdx = chunkCounterRef.current++;

    // Notify parent which sentence is about to play
    onChunkStart?.(sequence);

    try {
      // Resume context if suspended (browser autoplay policy)
      if (ctx.state === "suspended") {
        await ctx.resume();
      }

      const t0 = performance.now();

      // Decode base64 to ArrayBuffer
      const binaryString = atob(base64Audio);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      const decodeStart = performance.now();

      // Decode audio data
      const audioBuffer = await ctx.decodeAudioData(bytes.buffer);
      const decodeEnd = performance.now();
      const decodeMs = decodeEnd - decodeStart;
      const base64Ms = decodeStart - t0;

      // Play through analyser for amplitude data
      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(analyserRef.current!);

      // Notify that audio is actually playing (for viseme timeline activation + expression envelope)
      onPlaybackStart?.(sequence, audioBuffer.duration);

      // Wait for playback to finish, then play next
      await new Promise<void>((resolve) => {
        source.onended = () => resolve();
        source.start(0);
      });

      const playMs = performance.now() - decodeEnd;
      console.log(
        `⏱ [AudioPlayer] chunk#${chunkIdx} (seq=${sequence}): base64_decode=${base64Ms.toFixed(1)}ms, audio_decode=${decodeMs.toFixed(1)}ms, play=${playMs.toFixed(1)}ms, duration=${audioBuffer.duration.toFixed(2)}s`
      );

      // Add inter-sentence gap for natural speech rhythm
      if (queueRef.current.length > 0) {
        await new Promise<void>((r) => setTimeout(r, INTER_SENTENCE_GAP_MS));
      }

      // Play next chunk in queue
      await playNext();
    } catch (err) {
      console.error("[AudioPlayer] Error playing audio chunk:", err);
      // Skip failed chunk and continue
      await playNext();
    }
  }, [getAudioContext, startAmplitudeLoop, stopAmplitudeLoop, onChunkStart, onPlaybackStart, onQueueEmpty]);

  // Keep ref in sync so the enqueue effect always calls the latest version
  playNextRef.current = playNext;

  // Enqueue new audio chunks
  useEffect(() => {
    if (!audioChunk) return;

    queueRef.current.push(audioChunk);
    sequenceQueueRef.current.push(audioSequence ?? queueRef.current.length - 1);

    // If not currently playing, start playback
    if (!isPlayingRef.current) {
      playNextRef.current?.();
    }
  }, [audioChunk, audioSequence]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopAmplitudeLoop();
      if (audioContextRef.current) {
        audioContextRef.current.close();
      }
    };
  }, [stopAmplitudeLoop]);

  // This component doesn't render anything visible
  return null;
}

/**
 * Hook to extract audio chunks from the WebSocket messages
 * and manage the AudioPlayer state.
 */
export function useAudioQueue() {
  const [audioChunk, setAudioChunk] = useState<string | null>(null);
  const [amplitude, setAmplitude] = useState(0);

  const enqueueAudio = useCallback((base64Data: string) => {
    setAudioChunk(base64Data);
  }, []);

  return { audioChunk, amplitude, setAmplitude, enqueueAudio };
}
