import { useRef, useState, useCallback } from "react";

interface UseAudioCaptureReturn {
  /** Whether the mic is currently recording. */
  isRecording: boolean;
  /** Start recording from the microphone. */
  startRecording: () => Promise<void>;
  /** Stop recording and send the captured audio. */
  stopRecording: () => void;
  /** Whether mic permission has been granted. */
  hasPermission: boolean | null;
}

/**
 * Hook to capture audio from the microphone and send it as a single
 * base64-encoded WAV blob when recording stops.
 *
 * Design: Record → accumulate PCM chunks → encode as WAV → send via callback.
 * This keeps the protocol simple (one message per utterance) while allowing
 * the backend to do proper STT on the complete audio.
 */
export function useAudioCapture(
  onAudioReady: (base64Wav: string) => void,
): UseAudioCaptureReturn {
  const [isRecording, setIsRecording] = useState(false);
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const startRecording = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });

      setHasPermission(true);
      chunksRef.current = [];

      const mediaRecorder = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : "audio/webm",
      });

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = async () => {
        // Stop all tracks to release the mic
        stream.getTracks().forEach((track) => track.stop());

        const blob = new Blob(chunksRef.current, { type: "audio/webm" });

        // Convert to base64
        const reader = new FileReader();
        reader.onloadend = () => {
          const base64 = (reader.result as string).split(",")[1];
          if (base64) {
            onAudioReady(base64);
          }
        };
        reader.readAsDataURL(blob);

        setIsRecording(false);
      };

      mediaRecorderRef.current = mediaRecorder;
      mediaRecorder.start(250); // Collect data every 250ms
      setIsRecording(true);
    } catch (err) {
      console.error("[AudioCapture] Failed to start recording:", err);
      setHasPermission(false);
      setIsRecording(false);
    }
  }, [onAudioReady]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
      mediaRecorderRef.current.stop();
    }
  }, []);

  return { isRecording, startRecording, stopRecording, hasPermission };
}
