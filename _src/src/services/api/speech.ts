import { ApiError, API_ORIGIN, request } from './client.js'

const GEMINI_V1BETA = `${API_ORIGIN}/v1beta`
const ASR_MODEL = 'gemini-3.5-flash-lite'
const TTS_MODEL = 'gemini-2.5-flash-preview-tts'

export type TtsVoice = 'stella' | 'tide'

/** TTS 输出的裸 PCM 参数：24kHz、单声道、16-bit 小端（与 Gemini TTS 返回格式一致） */
export const TTS_SAMPLE_RATE = 24000

const blobToBase64 = async (blob: Blob): Promise<string> => {
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

const base64ToBytes = (base64: string): Uint8Array => {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

type GeminiGenerateResponse = {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string
        inlineData?: { mimeType?: string; data?: string }
      }>
    }
  }>
}

/** 语音识别：通过 Gemini 多模态音频理解转写 */
export const transcribe = async (
  apiKey: string,
  audio: Blob,
  signal?: AbortSignal
): Promise<string> => {
  const base64 = await blobToBase64(audio)
  const response = await request(
    `${GEMINI_V1BETA}/models/${ASR_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: audio.type || 'audio/wav', data: base64 } },
              {
                text: 'Transcribe the speech in this audio accurately. Output only the transcribed text with no extra commentary.',
              },
            ],
          },
        ],
      }),
      signal,
    }
  )
  const body = (await response.json()) as GeminiGenerateResponse
  const text = body.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? '')
    .join('')
    .trim()
  if (typeof text !== 'string') {
    throw new ApiError('protocol', 'Empty transcription response')
  }
  return text
}

/** 语音合成：调用 Gemini TTS，返回 24kHz 16-bit 单声道 PCM 字节流 */
export const synthesize = async (
  apiKey: string,
  text: string,
  voice: TtsVoice,
  signal: AbortSignal
): Promise<ReadableStream<Uint8Array>> => {
  const voiceName = voice === 'tide' ? 'Orus' : 'Aoede'
  const response = await request(
    `${GEMINI_V1BETA}/models/${TTS_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName } },
          },
        },
      }),
      signal,
    }
  )
  const body = (await response.json()) as GeminiGenerateResponse
  const audioData = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
    ?.inlineData?.data
  if (!audioData) {
    throw new ApiError('protocol', 'No audio data returned by Gemini TTS')
  }
  const pcm = base64ToBytes(audioData)
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(pcm)
      controller.close()
    },
  })
}
