import { translate, type TranslationMessage } from '../../i18n/index.js'
import { readServerSentEvents } from './sse.js'
import {
  resolveThinkingLevel,
  type ApiErrorBody,
  type ChatModel,
  type CreateMessageRequest,
  type Effort,
  type FileObject,
  type FilePurpose,
  type MessageStreamEvent,
  type MessageUsage,
  type StopReason,
  type WebSearchResult,
} from './types.js'

/** 构建期 API 地址，默认 https://generativelanguage.googleapis.com */
export const API_ORIGIN = __API_ORIGIN__
const GEMINI_V1BETA = `${API_ORIGIN}/v1beta`
const GEMINI_UPLOAD_V1BETA = `${API_ORIGIN}/upload/v1beta`

export type ApiErrorKind =
  /** 非 2xx 响应 */
  | 'http'
  /** 流中返回的错误帧，随后连接关闭 */
  | 'stream'
  /** 请求没有到达服务端（断网、跨域被拦截等） */
  | 'network'
  /** 流在结束前中断 */
  | 'interrupted'
  /** 响应不符合协议（如非 SSE 响应） */
  | 'protocol'

export class ApiError extends Error {
  readonly localMessage?: TranslationMessage

  constructor(
    readonly kind: ApiErrorKind,
    message: string | TranslationMessage,
    readonly status?: number
  ) {
    super(typeof message === 'string' ? message : translate(message.key, message.params))
    this.name = 'ApiError'
    this.localMessage = typeof message === 'string' ? undefined : message
  }
}

const isErrorBody = (value: unknown): value is ApiErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof (value as ApiErrorBody).error?.message === 'string'

const readErrorResponse = async (
  response: Response,
  kind: 'http' | 'protocol' = 'http',
  fallback = response.statusText
): Promise<ApiError> => {
  const text = await response.text().catch(() => '')
  let message = text || fallback
  try {
    const body: unknown = JSON.parse(text)
    if (isErrorBody(body)) {
      message = body.error.message
    }
  } catch {
    // 非 JSON 响应体直接展示原文
  }
  return new ApiError(kind, message, response.status)
}

export const request = async (url: string, init: RequestInit): Promise<Response> => {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw await readErrorResponse(response)
  }
  return response
}

/** 用 GET /v1beta/models 校验 Gemini API Key（不产生费用） */
export const verifyApiKey = async (apiKey: string, signal?: AbortSignal): Promise<void> => {
  await request(`${GEMINI_V1BETA}/models?key=${encodeURIComponent(apiKey)}`, {
    method: 'GET',
    signal,
  })
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
  xml: 'application/xml',
  js: 'text/javascript',
  ts: 'text/plain',
  py: 'text/x-python',
}

const guessMimeType = (file: File): string => {
  if (file.type) {
    return file.type
  }
  const dot = file.name.lastIndexOf('.')
  const ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : ''
  return MIME_BY_EXT[ext] ?? 'application/octet-stream'
}

type GeminiFileResponse = {
  file?: {
    name?: string
    displayName?: string
    mimeType?: string
    sizeBytes?: string | number
    createTime?: string
    uri?: string
  }
}

/** POST /upload/v1beta/files 通过 Gemini Files API 上传附件 */
export const uploadFile = async (
  apiKey: string,
  file: File,
  _purpose: FilePurpose | null,
  signal?: AbortSignal
): Promise<FileObject> => {
  const mimeType = guessMimeType(file)
  const boundary = `----gemini_${Math.random().toString(36).slice(2)}_${Date.now()}`
  const metadata = JSON.stringify({ file: { display_name: file.name } })
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    file,
    `\r\n--${boundary}--\r\n`,
  ])
  const response = await request(
    `${GEMINI_UPLOAD_V1BETA}/files?uploadType=multipart&key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
      signal,
    }
  )
  const data = (await response.json()) as GeminiFileResponse
  const uploaded = data.file
  const id = uploaded?.uri || uploaded?.name
  if (!id) {
    throw new ApiError('protocol', 'Missing file URI in Gemini upload response')
  }
  return {
    id,
    type: 'file',
    size_bytes: Number(uploaded.sizeBytes ?? file.size),
    created_at: uploaded.createTime ?? new Date().toISOString(),
    filename: uploaded.displayName ?? file.name,
    mime_type: uploaded.mimeType ?? mimeType,
  }
}

/** DELETE /v1beta/files/{name} */
export const deleteFile = async (apiKey: string, fileId: string): Promise<void> => {
  const match = /files\/[^/?#]+/.exec(fileId)
  const resourceName = match ? match[0] : fileId
  await request(`${GEMINI_V1BETA}/${resourceName}?key=${encodeURIComponent(apiKey)}`, {
    method: 'DELETE',
  })
}

type GeminiPart =
  | { text: string }
  | { fileData: { fileUri: string; mimeType: string } }

type GeminiContent = {
  role: 'user' | 'model'
  parts: GeminiPart[]
}

const toGeminiContents = (
  body: CreateMessageRequest
): { systemText: string; contents: GeminiContent[]; firstUserText: string } => {
  const reminders: string[] = []
  const contents: GeminiContent[] = []
  let firstUserText = ''

  const pushTurn = (role: 'user' | 'model', parts: GeminiPart[]) => {
    if (parts.length === 0) {
      return
    }
    const previous = contents.at(-1)
    if (previous && previous.role === role) {
      previous.parts.push(...parts)
    } else {
      contents.push({ role, parts })
    }
  }

  for (const message of body.messages) {
    if (message.role === 'latest_reminder') {
      if (message.content.trim()) {
        reminders.push(message.content.trim())
      }
      continue
    }
    if (message.role === 'user') {
      const parts: GeminiPart[] = []
      if (typeof message.content === 'string') {
        if (message.content) {
          parts.push({ text: message.content })
          if (!firstUserText) {
            firstUserText = message.content
          }
        }
      } else {
        for (const block of message.content) {
          if (block.type === 'text' && block.text) {
            parts.push({ text: block.text })
            if (!firstUserText) {
              firstUserText = block.text
            }
          } else if (block.type === 'image' || block.type === 'document') {
            parts.push({
              fileData: {
                fileUri: block.source.file_id,
                mimeType:
                  block.source.mime_type ||
                  (block.type === 'image' ? 'image/jpeg' : 'application/pdf'),
              },
            })
          }
        }
      }
      pushTurn('user', parts)
      continue
    }
    if (message.role === 'assistant') {
      const text = message.content
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map((block) => block.text)
        .join('')
      if (text) {
        pushTurn('model', [{ text }])
      }
    }
  }

  const latestReminder = reminders.at(-1)
  const systemText = latestReminder ? `${body.system}\n\n${latestReminder}` : body.system
  return { systemText, contents, firstUserText }
}

const effortToThinkingLevel = (
  model: ChatModel,
  effort: Effort | undefined
): 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH' =>
  resolveThinkingLevel(model, effort).toUpperCase() as
    | 'MINIMAL'
    | 'LOW'
    | 'MEDIUM'
    | 'HIGH'
    | 'XHIGH'

const mapFinishReason = (reason: string | undefined): StopReason => {
  switch (reason) {
    case 'MAX_TOKENS':
      return 'max_tokens'
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
    case 'PROHIBITED_CONTENT':
    case 'SPII':
      return 'refusal'
    default:
      return 'end_turn'
  }
}

const buildFallbackTitle = (text: string): string | undefined => {
  const cleaned = text.replace(/\s+/g, ' ').trim()
  if (!cleaned) {
    return undefined
  }
  return cleaned.length > 24 ? `${cleaned.slice(0, 24)}…` : cleaned
}

type GeminiStreamChunk = {
  responseId?: string
  modelVersion?: string
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string
        thought?: boolean
        thoughtSignature?: string
      }>
    }
    finishReason?: string
    groundingMetadata?: {
      webSearchQueries?: string[]
      groundingChunks?: Array<{
        web?: { uri?: string; title?: string }
      }>
    }
  }>
  usageMetadata?: {
    promptTokenCount?: number
    candidatesTokenCount?: number
    cachedContentTokenCount?: number
    thoughtsTokenCount?: number
  }
  error?: { message?: string }
}

/**
 * POST /v1beta/models/{model}:streamGenerateContent?alt=sse
 * 将 Gemini 原生 SSE 流适配为应用内部的 MessageStreamEvent。
 */
export async function* streamMessage(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal
): AsyncGenerator<MessageStreamEvent> {
  const { systemText, contents, firstUserText } = toGeminiContents(body)
  const enableSearch = body.tools.some((tool) => tool.type === 'deepseek_web_search')
  const payload: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: systemText }] },
    contents,
    generationConfig:
      body.thinking.type === 'enabled'
        ? {
            thinkingConfig: {
              includeThoughts: true,
              thinkingLevel: effortToThinkingLevel(body.model, body.output_config?.effort),
            },
          }
        : {
            thinkingConfig: { includeThoughts: false },
          },
  }
  if (enableSearch) {
    payload.tools = [{ google_search: {} }]
  }

  const response = await request(
    `${GEMINI_V1BETA}/models/${encodeURIComponent(body.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal,
    }
  )
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }

  let started = false
  let blockIndex = -1
  let currentKind: 'thinking' | 'text' | null = null
  let stopReason: StopReason = 'end_turn'
  let usage: MessageUsage | undefined
  const searchQueries = new Set<string>()
  const searchSources = new Map<string, { url: string; title: string }>()

  for await (const { event: eventName, data } of readServerSentEvents(response.body, signal)) {
    if (!data || data === '[DONE]') {
      continue
    }
    let chunk: GeminiStreamChunk
    try {
      chunk = JSON.parse(data) as GeminiStreamChunk
    } catch {
      if (eventName === 'error') {
        throw new ApiError('stream', data)
      }
      continue
    }
    if (isErrorBody(chunk)) {
      throw new ApiError('stream', chunk.error.message)
    }

    if (chunk.usageMetadata) {
      const u = chunk.usageMetadata
      usage = {
        input_tokens: u.promptTokenCount ?? 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: u.cachedContentTokenCount ?? 0,
        output_tokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
      }
    }

    if (!started) {
      started = true
      yield {
        type: 'message_start',
        message: {
          id: chunk.responseId ?? `gemini-${Date.now()}`,
          model: chunk.modelVersion ?? body.model,
          usage,
        },
      }
    }

    const candidate = chunk.candidates?.[0]
    if (!candidate) {
      continue
    }

    const grounding = candidate.groundingMetadata
    if (grounding?.webSearchQueries) {
      for (const q of grounding.webSearchQueries) {
        if (q.trim()) {
          searchQueries.add(q.trim())
        }
      }
    }
    if (grounding?.groundingChunks) {
      for (const item of grounding.groundingChunks) {
        const uri = item.web?.uri
        if (uri && !searchSources.has(uri)) {
          searchSources.set(uri, { url: uri, title: item.web?.title || uri })
        }
      }
    }

    for (const part of candidate.content?.parts ?? []) {
      if (!part.text) {
        continue
      }
      const nextKind = part.thought ? 'thinking' : 'text'
      if (currentKind !== nextKind) {
        if (currentKind !== null) {
          yield { type: 'content_block_stop', index: blockIndex }
        }
        blockIndex += 1
        currentKind = nextKind
        if (nextKind === 'thinking') {
          yield {
            type: 'content_block_start',
            index: blockIndex,
            content_block: { type: 'thinking', thinking: '', signature: '' },
          }
        } else {
          yield {
            type: 'content_block_start',
            index: blockIndex,
            content_block: { type: 'text', text: '' },
          }
        }
      }
      if (nextKind === 'thinking') {
        yield {
          type: 'content_block_delta',
          index: blockIndex,
          delta: { type: 'thinking_delta', thinking: part.text },
        }
      } else {
        yield {
          type: 'content_block_delta',
          index: blockIndex,
          delta: { type: 'text_delta', text: part.text },
        }
      }
    }

    if (candidate.finishReason) {
      stopReason = mapFinishReason(candidate.finishReason)
    }
  }

  if (!started) {
    throw new ApiError('interrupted', '')
  }

  if (currentKind === 'text' && searchSources.size > 0) {
    for (const source of searchSources.values()) {
      yield {
        type: 'content_block_delta',
        index: blockIndex,
        delta: {
          type: 'citations_delta',
          citation: {
            type: 'web_search_result_location',
            url: source.url,
            title: source.title,
            cited_text: '',
            encrypted_index: '',
          },
        },
      }
    }
  }

  if (currentKind !== null) {
    yield { type: 'content_block_stop', index: blockIndex }
  }

  if (searchSources.size > 0) {
    const toolId = `srvtoolu_s_1_${Date.now().toString(16)}`
    const queries = searchQueries.size > 0 ? [...searchQueries] : [firstUserText.slice(0, 60)]
    blockIndex += 1
    yield {
      type: 'content_block_start',
      index: blockIndex,
      content_block: {
        type: 'server_tool_use',
        id: toolId,
        name: 'deepseek_web_search',
        input: { action: 'search', queries },
        caller: { type: 'direct' },
        kind: 'search',
      },
    }
    yield { type: 'content_block_stop', index: blockIndex }

    const results: WebSearchResult[] = [...searchSources.values()].map((src) => ({
      type: 'web_search_result',
      title: src.title,
      url: src.url,
      snippet: '',
      site_icon: null,
      site_name: null,
      encrypted_content: '',
      page_age: null,
    }))
    blockIndex += 1
    yield {
      type: 'content_block_start',
      index: blockIndex,
      content_block: {
        type: 'web_search_tool_result',
        tool_use_id: toolId,
        content: results,
        kind: 'search',
      },
    }
    yield { type: 'content_block_stop', index: blockIndex }
  }

  yield {
    type: 'message_delta',
    delta: {
      stop_reason: stopReason,
      stop_sequence: null,
      ...(body.title?.enabled ? { title: buildFallbackTitle(firstUserText) } : {}),
    },
    usage,
  }
  yield { type: 'message_stop' }
}
