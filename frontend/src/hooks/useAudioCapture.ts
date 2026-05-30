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
 * Encode a Float32Array as a 16-bit mono WAV file.
 *
 * The backend's faster-whisper expects WAV (PCM int16) or raw float32.
 * WAV is the safest cross-browser format.
 */
function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = samples.length * (bitsPerSample / 8);

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // RIFF header
  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, "WAVE");

  // fmt chunk
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true); // chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  // data chunk
  writeString(view, 36, "data");
  view.setUint32(40, dataSize, true);

  // Write PCM samples (float32 → int16)
  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

function writeString(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Hook to capture audio from the microphone and send it as a single
 * base64-encoded WAV when recording stops.
 *
 * Flow: Record WebM → decode via AudioContext → resample to 16kHz → encode as WAV → base64 → send.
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

      // MediaRecorder outputs WebM/Opus — we convert to WAV in onstop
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
        // Release the mic
        stream.getTracks().forEach((track) => track.stop());

        const webmBlob = new Blob(chunksRef.current, { type: "audio/webm" });

        try {
          // Decode WebM → raw PCM using AudioContext
          const arrayBuffer = await webmBlob.arrayBuffer();
          const audioCtx = new AudioContext({ sampleRate: 16000 });
          const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
          await audioCtx.close();

          // Get mono float32 data (downmix if stereo)
          const pcm = audioBuffer.getChannelData(0);

          // Encode as 16-bit WAV at 16kHz
          const wavBuffer = encodeWav(pcm, audioBuffer.sampleRate);

          // Convert to base64 (chunked to avoid call stack overflow on large files)
          const bytes = new Uint8Array(wavBuffer);
          let binary = "";
          const chunkSize = 8192;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            const chunk = bytes.subarray(i, i + chunkSize);
            binary += String.fromCharCode(...chunk);
          }
          const base64 = btoa(binary);
          onAudioReady(base64);
        } catch (err) {
          console.error("[AudioCapture] WebM→WAV conversion failed:", err);
        }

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
