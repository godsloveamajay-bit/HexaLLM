import { useState, useEffect, useRef, useCallback } from 'react'
import {GitBranch, Command, 
  Send, Loader2, ChevronDown, Star,
  FileText, Sparkles, Zap, Scale, Brain, Settings2, User,
  Pencil, X, Paperclip, BookMarked, Clipboard, ClipboardCheck,
  Mic, MicOff, Square, Download, RotateCcw, AudioLines, Volume2, Pause,
  ChevronRight, Wrench, Lock, SlidersHorizontal, Globe, Sigma,
  Sliders, Shuffle,
} from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../store/auth'
import { isTauri, pet } from '../lib/tauri'
import { listen } from '@tauri-apps/api/event'
import { useSessions, activeSessionOf, type Session } from '../store/sessions'
import { prettyModel } from '../lib/models'
import PersonalitySliders from '../components/PersonalitySliders'
import { normalizeTraits, isActive as personalityActive, type TraitKey } from '../lib/personality'
import AiSparkle from '../components/AiSparkle'
import { LogoMark } from '../components/Logo'
import Markdown from '../components/ui/Markdown'
import ErrorHint from '../components/ui/ErrorHint'
import ExtensionSlot from '../components/extensions/ExtensionSlot'
import api, { baseURL } from '../lib/api'
import toast from 'react-hot-toast'
import { clsx } from 'clsx'

interface Citation {
  index: number; chunk_id: number | string; document_id?: number
  document_filename: string; score?: number; snippet: string; url?: string
}
interface RouteInfo { variant: string; chosen_model: string; reason: string; routed_variant?: string }
interface Message {
  id?: number
  role: 'user' | 'assistant' | 'system'
  content: string
  citations?: Citation[]
  route?: RouteInfo
  usage?: { prompt_tokens: number; completion_tokens: number }
  latency_ms?: number
  steps?: StepEvent[]
  is_bookmarked?: boolean
}
interface StepEvent { name: string; input: string; output: string; thought: string }
interface Template { id: number; name: string; content: string }
interface Attachment { type: 'image' | 'pdf' | 'text'; name: string; base64: string; preview?: string }
interface HexaLLMVariant {
  id: string; label: string; description: string; ready: boolean
  available_bases: string[]; missing_bases: string[]
}

const VARIANT_ICONS: Record<string, any> = {
  'hex-auto':         Shuffle,
  'hex-5.1-prime': Scale,
  'hex-4.2-code':     Zap,
  'hex-4.2-turbo':     Brain,
  'hex-4.3-write':    Sparkles,
  'hex-6.0-reason':    Brain,
  'hex-4.2-custom':   Settings2,
  'hex-4.2-math':     Sigma,
}

const CUSTOM_VARIANT_ID = 'hex-4.2-custom'
const AUTO_VARIANT_ID = 'hex-auto'
// Gemini-style starter prompts shown under the empty composer.
const SUGGESTIONS = [
  'Explain a complex topic simply',
  'Help me write or debug code',
  'Summarize an article or document',
  'Brainstorm ideas for a project',
]
// Guests have no server-side session; this local-only id keeps the streaming
// plumbing (liveStreams map) working while the backend persists nothing.
const GUEST_SESSION_ID = -1
// Generate an image client-side via Puter and return a persistable data URL
// (blob URLs die on reload, and the backend stores the reply as markdown).
async function puterImageDataUrl(prompt: string): Promise<string> {
  const { puter } = await import('@heyputer/puter.js')
  const img = await puter.ai.txt2img({ prompt, model: 'openai/gpt-image-2', ratio: { w: 1, h: 1 }, quality: 'medium' })
  if (!img?.src) throw new Error('no image returned')
  const blob = await (await fetch(img.src)).blob()
  return await new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(new Error('read failed'))
    r.readAsDataURL(blob)
  })
}
// Typewriter smoothing: the visible text drains its backlog toward the received
// text over roughly this window, so bursty/slow tokens read as a steady flow.
const STREAM_SMOOTH_MS = 350

interface StreamEntry {
  content: string; citations: Citation[]; route: RouteInfo | undefined
  usage: { prompt_tokens: number; completion_tokens: number } | undefined
  latency_ms: number; done: boolean
  onComplete: Array<(c: string, ci: Citation[], r: RouteInfo | undefined, u: StreamEntry['usage'], l: number) => void>
}
const liveStreams = new Map<number, StreamEntry>()

// ── CLI Thought Drawer ────────────────────────────────────────────────────
function ChatThoughtDrawer({ steps, reasoning, running, label = 'Agent Thinking' }: { steps: StepEvent[]; reasoning?: string; running: boolean; label?: string }) {
  const [open, setOpen] = useState(false)
  const prevRunning = useRef(false)
  const hasReasoning = !!(reasoning && reasoning.trim())

  useEffect(() => {
    // Open whenever a run is active (not only on the false→true edge) so the
    // reasoning drawer reliably expands on every message, even if the component
    // instance is reused across turns. Auto-collapse when the run ends.
    if (running) setOpen(true)
    else if (prevRunning.current) setOpen(false)
    prevRunning.current = running
  }, [running])

  if (steps.length === 0 && !hasReasoning && !running) return null

  return (
    <div className="mb-2 rounded-lg border border-gray-700/60 bg-gray-950/50 overflow-hidden text-xs">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-2 px-3 py-2 text-gray-400 hover:text-gray-200 hover:bg-gray-900 transition-colors"
      >
        <Brain className="w-3.5 h-3.5 text-secondary-400 flex-shrink-0" />
        <span className="flex-1 text-left font-medium text-secondary-300">
          {running ? `${label}…` : label}
        </span>
        {running && (
          <span className="flex gap-0.5">
            {[0, 0.15, 0.3].map((d, i) => (
              <span key={i} className="w-1 h-1 rounded-full bg-secondary-400 animate-bounce" style={{ animationDelay: `${d}s` }} />
            ))}
          </span>
        )}
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>

      {open && (hasReasoning || steps.length > 0) && (
        <div className="border-t border-gray-700/60 divide-y divide-gray-800/60">
          {hasReasoning && (
            <div className="px-3 py-2 text-gray-400 whitespace-pre-wrap font-mono leading-relaxed max-h-72 overflow-y-auto">
              {reasoning!.trim()}
            </div>
          )}
          {steps.map((s, i) => (
            <details key={i} className="group/step">
              <summary className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-gray-900 list-none">
                <Wrench className="w-3 h-3 text-secondary-500/80 flex-shrink-0" />
                <code className="text-secondary-400 font-mono">{s.name}</code>
                <span className="text-gray-600 truncate flex-1">{s.input.slice(0, 60)}{s.input.length > 60 ? '…' : ''}</span>
                <ChevronRight className="w-3 h-3 group-open/step:rotate-90 transition-transform flex-shrink-0" />
              </summary>
              <div className="px-3 pb-2 space-y-1">
                {s.thought && <p className="text-gray-500 italic">{s.thought}</p>}
                <pre className="bg-gray-900 rounded p-2 text-gray-300 overflow-x-auto whitespace-pre-wrap break-all font-mono">{s.output.slice(0, 800)}{s.output.length > 800 ? '\n…(truncated)' : ''}</pre>
              </div>
            </details>
          ))}
        </div>
      )}
    </div>
  )
}

// Split deepseek-r1 <think>…</think> reasoning out of the visible answer.
// Handles a still-streaming, unclosed <think> (everything after it is reasoning).
function splitThink(content: string): { think: string; clean: string; thinking: boolean } {
  let think = ''
  const closed = /<think>([\s\S]*?)<\/think>/gi
  let m: RegExpExecArray | null
  while ((m = closed.exec(content))) think += (think ? '\n' : '') + m[1].trim()
  let clean = content.replace(closed, '')
  let thinking = false
  const openIdx = clean.lastIndexOf('<think>')
  if (openIdx !== -1) {
    think += (think ? '\n' : '') + clean.slice(openIdx + '<think>'.length).trim()
    clean = clean.slice(0, openIdx)
    thinking = true
  }
  return { think: think.trim(), clean: clean.trim(), thinking }
}

// Playful status verbs cycled next to the avatar while the model works.
const THINK_VERBS = [
  'Thinking', 'Pondering', 'Reasoning', 'Cooking', 'Noodling', 'Mulling it over',
  'Connecting the dots', 'Synthesizing', 'Considering', 'Crunching', 'Brainstorming',
  'Untangling', 'Percolating', 'Working it out', 'Deliberating',
]

// Animated dots + a status label. `label` (e.g. "Searching the web") pins the
// text; otherwise it gently rotates through playful verbs. When `since` (a start
// timestamp in ms) is given, a live mm:ss counter is appended — on this CPU box
// web answers take a while to "read" the sources, so showing elapsed time makes
// it obvious the model is working, not frozen.
function ThinkingIndicator({ label, since }: { label?: string; since?: number }) {
  const [verb, setVerb] = useState(() => THINK_VERBS[Math.floor(Math.random() * THINK_VERBS.length)])
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (label) return
    const id = setInterval(() => {
      setVerb((v) => {
        let n = v
        while (n === v) n = THINK_VERBS[Math.floor(Math.random() * THINK_VERBS.length)]
        return n
      })
    }, 2200)
    return () => clearInterval(id)
  }, [label])
  useEffect(() => {
    if (!since) { setElapsed(0); return }
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - since) / 1000)))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [since])
  const mmss = since && elapsed >= 1
    ? ` ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`
    : ''
  return (
    <div className="flex items-center gap-2 py-2">
      <span className="text-sm text-gray-500 shimmer-text">{label || verb}…{mmss && <span className="text-gray-600 tabular-nums">{mmss}</span>}</span>
    </div>
  )
}

// ── Message bubble with copy/actions ────────────────────────────────────
function MessageBubble({
  msg, index, isLast, isActive, streamPhase, warmingModel, sending, onRegenerate, onFork, onForkFromHere, onBookmark, onEdit, isCliActive, activity, activitySince, reasoningPhase, model, onModelChange,
}: {
  msg: Message; index: number; isLast: boolean
  isActive: boolean; streamPhase: string; warmingModel?: string; sending: boolean
  onRegenerate: () => void; onFork?: () => void; onForkFromHere?: (messageId: number) => void; onBookmark?: (index: number) => void; onEdit?: (index: number) => void; isCliActive: boolean; activity?: string | null; activitySince?: number | null
  reasoningPhase?: boolean; model: string; onModelChange: (m: string) => void
}) {
  const [copied, setCopied] = useState(false)
  const isWarming   = streamPhase === 'warming'  && isLast && msg.role === 'assistant'
  const isThinking  = streamPhase === 'thinking' && isLast && msg.role === 'assistant'
  const isTyping    = streamPhase === 'typing'   && isLast && msg.role === 'assistant'
  // During the cold-load warm-up there are no tokens yet, so suppress the
  // generic "sending" typing indicator and show the warming notice instead.
  const isFastStream = sending && !isWarming && isLast && msg.role === 'assistant'
  const streaming   = isWarming || isThinking || isTyping || isFastStream
  // Fold deepseek-r1 <think> reasoning into the Agent Thinking drawer; show only
  // the clean answer in the message body.
  const { think, clean, thinking: thinkOpen } = splitThink(msg.content)
  const reasoningStreaming = (isTyping || isFastStream) && thinkOpen
  // The backend flags a reasoning turn up front so the Thought bubble appears
  // immediately, before the (slow on CPU) first <think> token streams in.
  // `reasoningPending` self-resolves: if the model answers directly (no <think>),
  // visible answer text clears it so the bubble never sticks.
  const reasoningActive = !!reasoningPhase && isLast && msg.role === 'assistant'
  const reasoningPending = reasoningActive && !think && !clean.trim()
  const showDrawer = (msg.steps && msg.steps.length > 0) || isCliActive || !!think || reasoningPending
  const drawerRunning = isCliActive || reasoningStreaming || reasoningPending
  const drawerLabel = (isCliActive || (msg.steps && msg.steps.length > 0)) ? 'Agent Thinking' : 'Thinking'

  const copyMsg = () => {
    navigator.clipboard.writeText(msg.content).then(() => {
      setCopied(true); setTimeout(() => setCopied(false), 2000)
    })
  }

  return (
    <div
      data-live-bubble={isLast && streaming ? 'true' : undefined}
      className={clsx('flex gap-3 group msg-in', msg.role === 'user' ? 'flex-row-reverse' : '')}
    >
      {/* Avatar */}
      {msg.role === 'user' ? (
        <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 bg-primary-600 shadow">
          <User className="w-4 h-4 text-white" />
        </div>
      ) : (
        <div className="w-8 h-8 flex items-center justify-center flex-shrink-0">
          <AiSparkle size={26} active={isActive} />
        </div>
      )}

      {/* Content */}
      {msg.role === 'assistant' ? (
        <div className="max-w-3xl flex-1">
          {showDrawer && (
            <ChatThoughtDrawer steps={msg.steps || []} reasoning={think} running={drawerRunning} label={drawerLabel} />
          )}
          {isWarming ? (
            <div className="flex items-center gap-2 py-2">
              <span className="inline-block w-3.5 h-3.5 border-2 border-gray-600 border-t-energy-400 rounded-full animate-spin" />
              <span className="text-sm text-energy-300/90">
                Warming up{warmingModel ? ` ${warmingModel}` : ' the model'}… the first response after idle can take up to a minute.
              </span>
            </div>
          ) : (isThinking || ((isTyping || isFastStream) && !clean.trim())) ? (
            // Show the thinking indicator until the model produces visible answer
            // text. Reasoning models stream <think>… first (no clean text yet), which
            // used to flip the body to an empty cursor — so this also keeps a status
            // label showing on every turn, and reflects web search when active.
            <ThinkingIndicator
              label={activity === 'searching' ? 'Searching the web' : activity === 'reading' ? 'Reading sources' : undefined}
              since={activitySince ?? undefined}
            />
          ) : (isTyping || isFastStream) ? (
            <div className="bg-gray-900 rounded-2xl px-4 py-3 prose prose-sm">
              <Markdown streaming>{clean}</Markdown>
              <span className="stream-cursor text-primary-500" />
            </div>
          ) : (
            <div className="bg-gray-900 rounded-2xl px-4 py-3 prose prose-sm">
              <Markdown>{clean}</Markdown>
            </div>
          )}

          {/* Token badge */}
          {!streaming && msg.usage && (
            <div className="mt-1 flex items-center gap-2 text-xs text-gray-600">
              <span>{(msg.usage.prompt_tokens + msg.usage.completion_tokens).toLocaleString()} tokens</span>
              {msg.latency_ms ? <span>· {(msg.latency_ms / 1000).toFixed(1)}s</span> : null}
            </div>
          )}

          {/* Auto variant: silent hint showing which variant this message was routed to */}
          {!streaming && msg.route?.routed_variant && (
            <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-gray-600">
              <Shuffle className="w-3 h-3 text-primary-500/60" />
              <span>
                Auto routed to <span className="text-gray-400 font-medium">{prettyModel(msg.route.routed_variant)}</span>
              </span>
              {msg.route.routed_variant !== model && (
                <button
                  onClick={() => onModelChange(msg.route!.routed_variant!)}
                  className="text-primary-400/80 hover:text-primary-300 underline underline-offset-2"
                >
                  use it for this chat
                </button>
              )}
            </div>
          )}

          {/* Citations */}
          {!streaming && msg.citations && msg.citations.length > 0 && (
            <div className="mt-3 pt-3 border-t border-gray-800 not-prose">
              <p className="text-xs text-gray-500 mb-2 flex items-center gap-1.5">
                <FileText className="w-3 h-3" />Sources
              </p>
              <div className="space-y-1.5">
                {msg.citations.map((c) => (
                  <details key={c.chunk_id} className="text-xs bg-gray-900 rounded-md border border-gray-800">
                    <summary className="cursor-pointer px-2.5 py-1.5 text-gray-400 hover:text-gray-200 flex items-center gap-2">
                      <span className="text-primary-400 font-mono">[{c.index}]</span>
                      {c.url ? (
                        <a href={c.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
                          className="truncate flex-1 text-primary-300 hover:underline">{c.document_filename}</a>
                      ) : (
                        <span className="truncate flex-1">{c.document_filename}</span>
                      )}
                      {typeof c.score === 'number'
                        ? <span className="text-gray-600">{c.score.toFixed(3)}</span>
                        : <Globe className="w-3 h-3 text-gray-600 flex-shrink-0" />}
                    </summary>
                    <p className="px-2.5 pb-2 text-gray-400 whitespace-pre-wrap leading-relaxed">
                      {c.snippet}{c.snippet.length >= 240 ? '…' : ''}
                    </p>
                  </details>
                ))}
              </div>
            </div>
          )}

          {/* Action row */}
          {!streaming && msg.content && (
            <div className="flex items-center gap-1 mt-2 opacity-0 group-hover:opacity-100 transition-opacity">
              <button onClick={copyMsg} className="btn-ghost py-1 px-2 text-xs gap-1">
                {copied ? <ClipboardCheck className="w-3.5 h-3.5 text-green-400" /> : <Clipboard className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              {msg.id && (
                <button onClick={() => onBookmark?.(index)} className="btn-ghost py-1 px-2 text-xs gap-1">
                  <Star className={clsx('w-3.5 h-3.5', msg.is_bookmarked && 'fill-current text-primary-400')} />
                  {msg.is_bookmarked ? 'Saved' : 'Save'}
                </button>
              )}
              {isLast && (
                <button onClick={onRegenerate} className="btn-ghost py-1 px-2 text-xs gap-1">
                  <RotateCcw className="w-3.5 h-3.5" />Regenerate
                </button>
              )}
              {msg.content && (
                <button onClick={() => onFork?.()} className="btn-ghost py-1 px-2 text-xs gap-1">
                  <GitBranch className="w-3.5 h-3.5" />Fork
                </button>
              )}
              {msg.id && msg.content && (
                <button onClick={() => onForkFromHere?.(msg.id!)} className="btn-ghost py-1 px-2 text-xs gap-1">
                  <GitBranch className="w-3.5 h-3.5" />Fork here
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="max-w-3xl">
          <div className="px-1 py-1 text-sm prose prose-sm prose-invert max-w-none">
            <Markdown>{msg.content}</Markdown>
          </div>
          {/* Copy for user message */}
          {msg.content && (
            <div className="flex justify-end mt-1 opacity-0 group-hover:opacity-100 transition-opacity">
              <button onClick={copyMsg} className="btn-ghost py-1 px-2 text-xs gap-1">
                {copied ? <ClipboardCheck className="w-3.5 h-3.5 text-green-400" /> : <Clipboard className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              {msg.id && (
                <button onClick={() => onBookmark?.(index)} className="btn-ghost py-1 px-2 text-xs gap-1">
                  <Star className={clsx('w-3.5 h-3.5', msg.is_bookmarked && 'fill-current text-primary-400')} />
                  {msg.is_bookmarked ? 'Saved' : 'Save'}
                </button>
              )}
              {msg.id && msg.role === 'user' && (
                <button onClick={() => onEdit?.(index)} className="btn-ghost py-1 px-2 text-xs gap-1">
                  <Pencil className="w-3.5 h-3.5" />Edit
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────

export default function ChatPage() {
  const { user } = useAuth()
  const isGuest = !user
  // Free trial: how many guest messages remain today (from the backend), and
  // whether the daily cap has been hit (locks the composer behind a sign-up CTA).
  const [guestRemaining, setGuestRemaining] = useState<number | null>(null)
  const [guestBlocked, setGuestBlocked] = useState(false)
  const [streamError, setStreamError] = useState<string | null>(null)
  const { sessions, activeId, loaded: sessionsLoaded, fetch: fetchSessions, create: createSession,
          remove: deleteSession, setActive: selectSessionId, update: updateSession } = useSessions()
  const activeSession = activeSessionOf({ sessions, activeId })
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const wantsNew = searchParams.get('new') === '1'
  const requestedIdRef = useRef<number | null>(null)
  // In-flight session creation from "New Chat". Sends made while it resolves
  // must reuse it — otherwise they'd fall back to the stale active session and
  // quietly continue the previous chat (the reported bug).
  const pendingSessionRef = useRef<Promise<Session | null> | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [model, setModel] = useState(user?.ai_default_model || 'hex-5.1-prime')
  const [sending, setSending] = useState(false)
  const [streamPhase, setStreamPhase] = useState<'idle' | 'thinking' | 'warming' | 'typing'>('idle')
  const [showJump, setShowJump] = useState(false)
  const [webSearch, setWebSearch] = useState(false)
  const [streamActivity, setStreamActivity] = useState<string | null>(null)
  const [activitySince, setActivitySince] = useState<number | null>(null)
  const [warmingModel, setWarmingModel] = useState<string>('')
  // True once the backend signals a reasoning turn — shows the Thought bubble
  // immediately, before the (often minute-away on CPU) first <think> token.
  const [reasoningPhase, setReasoningPhase] = useState(false)
  const [systemPrompt, setSystemPrompt] = useState('')
  const [showSystem, setShowSystem] = useState(false)
  const [showPrompts, setShowPrompts] = useState(false)
  const [promptOptions, setPromptOptions] = useState<{ id: number; title: string; content: string }[]>([])
  const [showInspector, setShowInspector] = useState(false)
  const [variants, setVariants] = useState<HexaLLMVariant[]>([])
  const [hubModels, setHubModels] = useState<{ slug: string; name: string }[]>([])
  const [pluginModels, setPluginModels] = useState<{ id: string; name: string }[]>([])
  const [ollamaModels, setOllamaModels] = useState<string[]>([])
  const [attachment, setAttachment] = useState<Attachment | null>(null)
  const [templates, setTemplates] = useState<Template[]>([])
  const [showTemplates, setShowTemplates] = useState(false)
  const [newTemplateName, setNewTemplateName] = useState('')
  // Per-message temperature override.
  const [temperature, setTemperature] = useState<number | null>(typeof user?.ai_temperature === 'number' ? user.ai_temperature : null)
  // Personality Engine — sliders shaping the model's voice + sampling.
  const [personality, setPersonality] = useState<Record<TraitKey, number>>(normalizeTraits(user?.ai_personality))
  const [showPersonality, setShowPersonality] = useState(false)
  const [savingPersonality, setSavingPersonality] = useState(false)
  const [listening, setListening] = useState(false)     // mic is recording
  const [transcribing, setTranscribing] = useState(false) // uploading → Whisper
  const [greeting, setGreeting] = useState<string | null>(null)
  const [greetingLoading, setGreetingLoading] = useState(false)
  const [continueSession, setContinueSession] = useState<{ id: number; title: string } | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>(SUGGESTIONS)
  const [suggestionsPersonal, setSuggestionsPersonal] = useState(false)

  useEffect(() => {
    if (!isTauri()) return
    let unlisten: (() => void) | undefined
    ;(async () => {
      unlisten = await listen('pet:reply', (e: any) => {
        const text = e?.payload?.text
        if (typeof text === 'string' && text.trim()) {
          setInput(text)
          textareaRef.current?.focus()
        }
      })
    })()
    return () => { if (unlisten) unlisten() }
  }, [])

  // ── Voice mode (hands-free talk-and-hear) ───────────────────────────────
  // Continuous loop: mic → VAD → server Whisper (invisible plumbing) → send →
  // spoken reply via TTS. Transcripts still land in chat history — that's how
  // the models "hear". The plain mic button (toggleVoice) is untouched.
  const [voiceMode, setVoiceMode] = useState(false)       // master toggle
  const [voiceLive, setVoiceLive] = useState(false)       // VAD mic is recording
  const [voiceSpeaking, setVoiceSpeaking] = useState(false) // TTS playback
  const [voiceHeld, setVoiceHeld] = useState(false)       // utterance queued
  const voiceModeRef = useRef(false)
  const voiceStreamRef = useRef<MediaStream | null>(null)
  const voiceRecRef = useRef<MediaRecorder | null>(null)
  const voiceChunksRef = useRef<Blob[]>([])
  const voiceVadRef = useRef<{ raf: number; analyser: AnalyserNode | null; inSpeech: boolean; said: boolean; lastSpeechAt: number; startAt: number } | null>(null)
  const voiceMicStateRef = useRef<'off' | 'recording' | 'paused' | 'transcribing'>('off')
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null)
  const voiceQueueRef = useRef<{ el: HTMLAudioElement; close: () => void }[]>([])
  const voiceHeldTextRef = useRef('')
  const voiceBusyRef = useRef(false)
  const voiceSpeakRef = useRef<(t: string) => void>(() => {})
  const voiceResumeRef = useRef<() => void>(() => {})
  const voiceDrainRef = useRef<() => void>(() => {})

  // Raw model access (Hyper+ plans) + advanced Ollama params
  const hasRawAccess = !!user?.is_admin || user?.subscription?.plan?.slug === 'hyper' || user?.subscription?.plan?.slug === 'supreme'
  const [ollamaOptions, setOllamaOptions] = useState<Record<string, any>>({})
  const [showAdvanced, setShowAdvanced] = useState(false)

  const bottomRef    = useRef<HTMLDivElement>(null)
  const scrollRef    = useRef<HTMLDivElement>(null)
  const atBottomRef  = useRef(true)
  const textareaRef  = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const mountedRef   = useRef(true)
  const abortRef     = useRef<AbortController | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef   = useRef<MediaStream | null>(null)
  const audioChunksRef   = useRef<Blob[]>([])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      try { mediaRecorderRef.current?.stop() } catch {}
      mediaStreamRef.current?.getTracks().forEach(t => t.stop())
      stopVoice()
    }
  }, [])

  useEffect(() => {
    if (!showTemplates) return
    const close = (e: MouseEvent) => {
      if (!(e.target as Element).closest('[data-templates-panel]')) setShowTemplates(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [showTemplates])

  useEffect(() => {
    // Model lists are public; everything else is account-bound, so guests skip it.
    loadVariants(); loadOllamaModels(); loadHubModels()
    if (!isGuest) {
      fetchSessions(); loadTemplates()
    }
  }, [isGuest, fetchSessions])

  // Gemini sidebar → chat: load the messages for a session the user picked.
  useEffect(() => {
    if (isGuest || activeId === null || !sessionsLoaded) return
    if (requestedIdRef.current === activeId) {
      requestedIdRef.current = null
      loadSessionMessages(activeId)
    }
  }, [activeId, isGuest, sessionsLoaded])

  // First visit: open the most recent chat. "?new=1" (sidebar button) starts
  // fresh — and must do so even when a chat is already active (previously the
  // activeId guard swallowed the param, so "New Chat" silently kept the last
  // session and new messages continued that chat).
  useEffect(() => {
    if (isGuest || !sessionsLoaded) return
    if (wantsNew) {
      newChat()
      navigate('/chat', { replace: true })
      return
    }
    if (activeId !== null) return
    if (sessions.length > 0) requestSession(sessions[0].id)
  }, [isGuest, sessionsLoaded, wantsNew, sessions.length, activeId])

  // A share link / "Use in Chat" deep-link (?model=custom:<slug>) selects the
  // Model Hub entry — the backend resolves it; we just surface its label.
  const modelParam = searchParams.get('model')
  useEffect(() => {
    if (modelParam && modelParam.startsWith('custom:')) {
      setModel(modelParam)
      navigate('/chat', { replace: true })
    }
  }, [modelParam])

  useEffect(() => {
    if (model.startsWith('custom:')) return
    if (variants.length > 0 && sessions.length === 0) {
      // Prefer the user's configured default model when it's available,
      // otherwise fall back to the first ready variant.
      const pref = user?.ai_default_model
      const prefReady = pref && variants.some((v) => v.id === pref && v.ready)
      const first = variants.find((v) => v.ready)
      if (prefReady) setModel(pref!)
      else if (first) setModel(first.id)
    }
  }, [variants, sessions, user, model])

  useEffect(() => {
    if (messages.length > 0) return
    let cancelled = false
    setGreetingLoading(true)
    api.post('/chat/greeting').then(({ data }) => {
      if (!cancelled) {
        setGreeting(data.greeting)
        setGreetingLoading(false)
        if (data?.continue_session?.id && data.continue_session.title) {
          setContinueSession({ id: data.continue_session.id, title: data.continue_session.title })
        }
      }
    }).catch(() => {
      if (!cancelled) {
        setGreeting('What can I help with?')
        setGreetingLoading(false)
      }
    })
    return () => { cancelled = true }
  }, [messages.length === 0])

  // Personalized starter prompts ("continue where you left off" + new ideas),
  // grounded in the user's memories and recent chats. Falls back to the static
  // defaults for guests / empty history.
  useEffect(() => {
    if (messages.length > 0) return
    let cancelled = false
    api.post('/chat/suggestions').then(({ data }) => {
      if (!cancelled && Array.isArray(data?.suggestions) && data.suggestions.length >= 2) {
        setSuggestions(data.suggestions)
        setSuggestionsPersonal(!!data.personalized)
      }
    }).catch(() => { /* keep defaults */ })
    return () => { cancelled = true }
  }, [messages.length === 0])

  const loadVariants = async () => {
    try { const { data } = await api.get('/models/hexallm/variants'); setVariants(data.variants || []) } catch {}
  }
  const loadHubModels = async () => {
    try {
      const { data } = await api.get('/models')
      setHubModels((data || []).filter((m: any) => m?.is_public !== false).map((m: any) => ({ slug: m.slug, name: m.name })))
    } catch {}
    if (!user) { setPluginModels([]); return }
    try {
      const { data } = await api.get('/plugins/models')
      setPluginModels((data?.models || []).map((m: any) => ({ id: m.id, name: m.name })))
    } catch {}
  }
  const loadTemplates = async () => {
    if (!user) { setTemplates([]); return }
    try { const { data } = await api.get('/templates'); setTemplates(data) } catch {}
  }
  const loadOllamaModels = async () => {
    if (!user) { setOllamaModels([]); return }
    try { const { data } = await api.get('/models/ollama/list'); setOllamaModels((data.models || []).map((m: any) => m.name)) } catch {}
  }
  // Re-fetch raw models when access level changes
  useEffect(() => { if (hasRawAccess) loadOllamaModels() }, [hasRawAccess])

  // Auto-scroll to the newest message ONLY when the user is already near the
  // bottom. Otherwise streaming tokens (which update `messages` constantly) kept
  // yanking the view down while they tried to read earlier replies.
  useEffect(() => { if (atBottomRef.current) bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages])

  // Follow mode: while a reply streams, the live bubble is pinned to the bottom
  // edge of the viewport. Scrolling UP is free (read earlier replies), but
  // scrolling down stops at the bubble — it follows you down, so the answer
  // never disappears under the fold while you read. The clamp releases as soon
  // as generation finishes.
  const clampFollow = useCallback(() => {
    if (streamPhase === 'idle' && !sending) return
    const el = scrollRef.current
    if (!el) return
    const bub = el.querySelector('[data-live-bubble]')
    if (!bub) return
    const viewportTop = el.getBoundingClientRect().top
    const bubbleBottom = (bub as HTMLElement).getBoundingClientRect().bottom - viewportTop + el.scrollTop
    const maxScroll = bubbleBottom - el.clientHeight + 24
    if (el.scrollTop > maxScroll) el.scrollTop = maxScroll
  }, [streamPhase, sending])

  useEffect(() => { clampFollow() }, [messages, streamPhase, sending, clampFollow])

  const onMessagesScroll = () => {
    const el = scrollRef.current
    if (!el) return
    clampFollow()
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    atBottomRef.current = near
    setShowJump(!near)
  }
  const jumpToLatest = () => {
    atBottomRef.current = true
    setShowJump(false)
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }

  // Esc stops an in-progress generation from anywhere in the chat.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (streamPhase !== 'idle' || sending)) { abortRef.current?.abort() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [streamPhase, sending])

  useEffect(() => {
    const ta = textareaRef.current; if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`
  }, [input])

  const loadSessionMessages = async (id: number) => {
    setSending(false); setStreamPhase('idle')
    setAttachment(null)
    const live = liveStreams.get(id)
    if (live) {
      if (live.done) {
        try { const { data } = await api.get(`/chat/sessions/${id}/messages`); setMessages(data.map((m: any) => ({ id: m.id, role: m.role as Message['role'], content: m.content, steps: m.steps || undefined, is_bookmarked: !!m.is_bookmarked }))) } catch {}
        liveStreams.delete(id)
      } else {
        try { const { data } = await api.get(`/chat/sessions/${id}/messages`); setMessages([...data.map((m: any) => ({ role: m.role as Message['role'], content: m.content, steps: m.steps || undefined })), { role: 'assistant' as const, content: live.content }]) } catch { setMessages([{ role: 'assistant' as const, content: live.content }]) }
        setSending(true); setStreamPhase(live.content ? 'typing' : 'thinking')
        live.onComplete.push((content, citations, route, usage, latency_ms) => {
          if (!mountedRef.current) return
          liveStreams.delete(id)
          setMessages(prev => { const u = [...prev]; const l = u[u.length - 1]; if (l?.role === 'assistant') u[u.length - 1] = { ...l, content, citations: citations.length ? citations : undefined, route, usage, latency_ms }; return u })
          setSending(false); setStreamPhase('idle')
        })
      }
      return
    }
    try { const { data } = await api.get(`/chat/sessions/${id}/messages`); setMessages(data.map((m: any) => ({ id: m.id, role: m.role, content: m.content, steps: m.steps || undefined, is_bookmarked: !!m.is_bookmarked }))) } catch {}
  }

  // Sidebar click → load that chat. The ref marks the click so the activeId
  // watcher loads messages exactly once for user picks (not for create()).
  const requestSession = (id: number) => {
    const s = useSessions.getState().sessions.find((x) => x.id === id)
    if (s) setModel(s.model_name)
    requestedIdRef.current = id
    selectSessionId(id)
  }

  // ── Stop generation ───────────────────────────────────────────────────
  const stopGeneration = () => {
    abortRef.current?.abort()
    setSending(false)
    setStreamPhase('idle')
  }

  // ── Session management ────────────────────────────────────────────────
  // NB: does NOT clear the message list — sendMessage calls this *after* adding
  // the user's message, so wiping here would drop the first message of a new
  // chat (the bug where the send appeared to do nothing and the picker stayed).
  // Explicit "New Chat" (sidebar / header) — start a fresh empty session.
  const newChat = async () => {
    setMessages([])
    setInput('')
    setAttachment(null)
    setStreamError(null)
    if (isGuest) return
    const p = createSession(model, systemPrompt).catch(() => null)
    pendingSessionRef.current = p
    const created = await p
    if (pendingSessionRef.current === p) pendingSessionRef.current = null
    if (!created) setStreamError('Could not start a new chat.')
  }

  useEffect(() => {
    if (activeId === null && !isGuest) setMessages([])
  }, [activeId, isGuest])

  // ── Send / regenerate ────────────────────────────────────────────────
  const doStream = useCallback(async (userMessages: Message[], session: { id: number }, isFirst: boolean, opts: { regenerate?: boolean } = {}) => {
    const entry: StreamEntry = { content: '', citations: [], route: undefined, usage: undefined, latency_ms: 0, done: false, onComplete: [] }
    liveStreams.set(session.id, entry)

    abortRef.current = new AbortController()
    setSending(true)
    setStreamError(null)
    setReasoningPhase(false)
    setStreamPhase('thinking')
    voiceBusyRef.current = true

    // Text-to-image requests are generated client-side with Puter (no server
    // key needed): detect the intent, generate, then hand the data URL to the
    // backend so it streams the reply exactly like the old Stability path.
    const lastUserText = [...userMessages].reverse().find((m) => m.role === 'user')?.content || ''
    if (isTauri()) pet.status('working', lastUserText.slice(0, 80))
    let imageResultB64: string | null = null
    if (user && !attachment && lastUserText.trim()) {
      try {
        const { data } = await api.post('/chat/image-intent', { text: lastUserText })
        if (data?.prompt) {
          setStreamActivity('Generating an image…')
          try {
            // Puter can hang indefinitely when its popup/WebSocket is blocked
            // (some browsers/networks). Never let a send stall on it — fall
            // back to the server-side Stability path after a timeout.
            imageResultB64 = await Promise.race([
              puterImageDataUrl(data.prompt),
              new Promise<null>((res) => setTimeout(() => res(null), 20000)),
            ])
          } catch {
            imageResultB64 = null // fall back to the backend (Stability) path
          }
        }
      } catch {
        // endpoint unavailable — let the backend decide server-side
      }
    }

    // Typewriter smoothing buffer: tokens arrive in bursts (and slowly, on CPU),
    // so rather than repainting whole tokens we animate the *visible* length
    // toward the received length at an adaptive cadence — a burst speeds up to
    // catch up, a trickle flows char-by-char. Decouples render from net jitter.
    let rafId: number | null = null
    let displayed = 0      // chars currently shown
    let carry = 0          // fractional-char accumulator between frames
    let lastTs = 0
    let finalized = false

    const setLast = (patch: Partial<Message>) => {
      if (!mountedRef.current) return
      setMessages(m => {
        const u = [...m]; const l = u[u.length - 1]
        if (l?.role === 'assistant') u[u.length - 1] = { ...l, ...patch }
        return u
      })
    }
    const renderDisplayed = () => {
      if (!mountedRef.current) return
      setMessages(m => {
        const u = [...m]; const l = u[u.length - 1]
        if (l?.role === 'assistant') {
          // Never move backwards: if something already showed more (e.g. a session
          // resume rendered the full buffer), catch up instead of shrinking.
          if (l.content.length > displayed) displayed = Math.min(entry.content.length, l.content.length)
          u[u.length - 1] = { ...l, content: entry.content.slice(0, displayed), citations: entry.citations.length ? entry.citations : undefined, route: entry.route }
        }
        return u
      })
    }
    const finalize = () => {
      if (finalized) return
      finalized = true
      if (!mountedRef.current) return
      setLast({ content: entry.content, citations: entry.citations.length ? entry.citations : undefined, route: entry.route, usage: entry.usage, latency_ms: entry.latency_ms })
      setSending(false); setStreamPhase('idle'); setWarmingModel(''); setStreamActivity(null); setActivitySince(null); setReasoningPhase(false)
      if (isTauri()) pet.status('done', entry.content.slice(0, 80))
      voiceBusyRef.current = false
      voiceDrainRef.current?.()
    }
    const pump = (ts: number) => {
      if (!lastTs) lastTs = ts
      const dt = Math.min(ts - lastTs, 100); lastTs = ts   // clamp gaps (hidden tab)
      const target = entry.content.length
      let backlog = target - displayed
      if (backlog > 0) {
        // Drain the current backlog over ~STREAM_SMOOTH_MS; once the stream is
        // done finish quickly so the tail doesn't dribble out.
        let cps = backlog / (STREAM_SMOOTH_MS / 1000)
        if (entry.done) cps = Math.max(cps, backlog / 0.1, 120)
        carry += cps * dt / 1000
        const step = Math.floor(carry)
        if (step > 0) {
          carry -= step
          displayed = Math.min(target, displayed + step)
          renderDisplayed()
          backlog = target - displayed
        }
      }
      if (entry.done && displayed >= target) { rafId = null; finalize(); return }
      if (!entry.done && backlog <= 0) { rafId = null; return }   // idle until next token
      rafId = requestAnimationFrame(pump)
    }
    const ensurePump = () => {
      if (rafId === null && !finalized) { lastTs = 0; rafId = requestAnimationFrame(pump) }
    }

    let firstToken = true
    let errored = false

    try {
      const token = localStorage.getItem('token')
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (token) headers.Authorization = `Bearer ${token}`
      const resp = await fetch(`${baseURL}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model, messages: userMessages, session_id: session.id > 0 ? session.id : null, system_prompt: systemPrompt || null, stream: true, ...(temperature != null ? { temperature } : {}), ...(personalityActive(personality) ? { personality } : {}), ...(opts.regenerate ? { regenerate: true } : {}), ...(webSearch ? { web_search: true } : {}), attachment_base64: attachment?.base64 || null, attachment_type: attachment?.type || null, attachment_name: attachment?.name || null, image_result_base64: imageResultB64, ...(Object.keys(ollamaOptions).length > 0 ? { ollama_options: ollamaOptions } : {}) }),
        signal: abortRef.current.signal,
      })

      // Guest daily cap reached (or other rejection) — surface a sign-up CTA
      // instead of trying to read a stream that isn't there.
      if (!resp.ok) {
        let detail = 'Failed to send message'
        try { detail = (await resp.json()).detail || detail } catch {}
        if (resp.status === 429 && isGuest) { setGuestBlocked(true); setGuestRemaining(0) }
        setStreamError(detail)
        errored = true
        liveStreams.delete(session.id)
        entry.done = true
        if (mountedRef.current) { setMessages(m => m.slice(0, -1)); setSending(false); setStreamPhase('idle'); setStreamActivity(null); setActivitySince(null); setReasoningPhase(false) }
        return
      }

      const reader = resp.body!.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let sepIdx: number
        while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, sepIdx); buffer = buffer.slice(sepIdx + 2)
          let event = 'message'; const dataLines: string[] = []
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim()
            else if (line.startsWith('data: ')) dataLines.push(line.slice(6))
            else if (line.startsWith('data:')) dataLines.push(line.slice(5))
          }
          const data = dataLines.join('\n')
          if (event === 'route') { try { entry.route = JSON.parse(data) } catch {} }
          else if (event === 'guest') { try { const g = JSON.parse(data); setGuestRemaining(typeof g.remaining === 'number' ? g.remaining : null) } catch {} }
          else if (event === 'citations') { try { entry.citations = JSON.parse(data) } catch {} }
          else if (event === 'usage') { try { const p = JSON.parse(data); entry.usage = { prompt_tokens: p.prompt_tokens || 0, completion_tokens: p.completion_tokens || 0 }; entry.latency_ms = p.latency_ms || 0 } catch {} }
          else if (event === 'warming') {
            // Model isn't resident yet (cold start) — first token may take a while.
            // Show the branded variant label; never leak a raw model name to non-admins.
            try {
              const w = JSON.parse(data); const m = w.model || ''
              setWarmingModel((user?.is_admin || m.startsWith('hex-')) ? prettyModel(m) : '')
            } catch {}
            setStreamPhase('warming')
          }
          else if (event === 'searching') {
            // Web search in progress — drives the "Searching the web" status label.
            // Start the elapsed timer so the (slow) wait reads as working, not hung.
            if (mountedRef.current) { setStreamActivity('searching'); setActivitySince(Date.now()) }
          }
          else if (event === 'reading') {
            // Sources fetched; model is now prefilling them (the slow part on CPU).
            if (mountedRef.current) setStreamActivity('reading')
          }
          else if (event === 'reasoning') {
            // Reasoning turn — surface the Thought bubble right away and start the
            // elapsed timer so the long prefill reads as working, not frozen.
            if (mountedRef.current) { setReasoningPhase(true); setActivitySince(Date.now()) }
          }
          else if (event === 'step') {
            try {
              const step: StepEvent = JSON.parse(data)
              if (mountedRef.current) {
                setMessages(m => {
                  const u = [...m]; const l = u[u.length - 1]
                  if (l?.role === 'assistant') u[u.length - 1] = { ...l, steps: [...(l.steps || []), step] }
                  return u
                })
              }
            } catch {}
          }
          else if (data !== '[DONE]' && data) {
            if (firstToken) { firstToken = false; setStreamPhase('typing'); setStreamActivity(null); setActivitySince(null) }
            entry.content += data
            if (mountedRef.current) ensurePump()
          }
        }
      }
    } catch (e: any) {
      errored = true
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null }
      if (e?.name !== 'AbortError') {
        setStreamError('Failed to send message')
        if (mountedRef.current) setMessages((m) => m.slice(0, -1))
      } else if (mountedRef.current) {
        // User hit stop — reveal everything received so far (skip smoothing).
        setMessages(m => { const u = [...m]; const l = u[u.length - 1]; if (l?.role === 'assistant') u[u.length - 1] = { ...l, content: entry.content, citations: entry.citations.length ? entry.citations : undefined, route: entry.route }; return u })
      }
      liveStreams.delete(session.id)
      entry.done = true
      if (mountedRef.current) { setSending(false); setStreamPhase('idle'); setStreamActivity(null); setActivitySince(null); setReasoningPhase(false) }
      if (isTauri()) pet.status('needs_input', 'Chat failed')
      voiceBusyRef.current = false
      return
    } finally {
      entry.done = true
      entry.onComplete.forEach(fn => fn(entry.content, entry.citations, entry.route, entry.usage, entry.latency_ms))
      setTimeout(() => liveStreams.delete(session.id), 10_000)
      if (!errored) {
        // Let the smoothing buffer finish revealing the tail, then finalize
        // (applies usage/latency + flips back to idle). ensurePump also covers
        // the zero-token case where the pump never started.
        ensurePump()
      }
      // Voice mode: speak the finished reply, or hand the mic back if it failed.
      if (voiceModeRef.current) {
        const body = entry.content.trim()
        if (!errored && body) voiceSpeakRef.current(body)
        else voiceResumeRef.current()
      }
      setAttachment(null)
      if (!errored && isFirst && session && session.id > 0) {
        api.post(`/chat/sessions/${session.id}/rename`).then(({ data }) => {
          updateSession(session.id, { title: data.title })
        }).catch(() => {})
      }
    }
  }, [model, systemPrompt, attachment])

  const pushText = async (text: string) => {
    if (!text.trim() || streamPhase !== 'idle' || sending) return
    if (isGuest && guestBlocked) return
    const userMsg: Message = { role: 'user', content: text.trim() }
    const newMessages = [...messages, userMsg]
    setMessages([...newMessages, { role: 'assistant', content: '' }])
    setInput('')
    const isFirst = messages.length === 0
    let session: { id: number } | null
    try {
      const pending = pendingSessionRef.current
      if (pending) {
        const created = await pending
        if (!created) throw new Error('session create failed')
        session = created
      } else if (isGuest) {
        session = { id: GUEST_SESSION_ID }
      } else {
        session = activeSession ?? await createSession(model, systemPrompt)
      }
    } catch {
      // Session couldn't be created — undo the optimistic user/assistant bubbles
      // so the composer isn't left in a half-sent state.
      setStreamError('Could not start the chat. Please try again.')
      if (mountedRef.current) { setMessages(messages); setInput(text.trim()) }
      return
    }
    if (!session) return
    await doStream(newMessages, session, isFirst)
  }

  const sendMessage = async () => {
    await pushText(input)
  }

  const regenerate = async () => {
    if (streamPhase !== 'idle' || sending) return
    if (isGuest && guestBlocked) return
    const session = isGuest ? { id: GUEST_SESSION_ID } : activeSession
    if (!session) return
    // Find last user message index
    const lastUserIdx = [...messages].reverse().findIndex(m => m.role === 'user')
    if (lastUserIdx === -1) return
    const userMsgIdx = messages.length - 1 - lastUserIdx
    const history = messages.slice(0, userMsgIdx + 1)
    // Replace from that point: keep history up to & including last user msg, add empty assistant slot
    setMessages([...history, { role: 'assistant', content: '' }])
    await doStream(history, session, false, { regenerate: true })
  }

  const forkSession = async () => {
    if (!activeSession) return
    try {
      const { data } = await api.post(`/chat/sessions/${activeSession.id}/fork`)
      await fetchSessions()
      selectSessionId(data.id)
      toast.success('Conversation forked')
    } catch {
      toast.error('Failed to fork conversation')
    }
  }


  const toggleBookmark = async (index: number) => {
    const msg = messages[index]
    if (!msg?.id) return
    try {
      const { data } = await api.post(`/chat/messages/${msg.id}/bookmark`)
      setMessages((prev) => prev.map((m, i) => i === index ? { ...m, is_bookmarked: !!data.is_bookmarked } : m))
    } catch {
      toast.error('Failed to bookmark message')
    }
  }


  const forkFromMessage = async (messageId: number) => {
    if (!activeSession) return
    try {
      const { data } = await api.post(`/chat/sessions/${activeSession.id}/fork`, null, { params: { from_message_id: messageId } })
      await fetchSessions()
      selectSessionId(data.id)
      toast.success('Conversation forked')
    } catch {
      toast.error('Failed to fork conversation')
    }
  }

  const editMessage = async (index: number) => {
    const msg = messages[index]
    if (!msg?.id || msg.role !== 'user') return
    try {
      await api.patch(`/chat/messages/${msg.id}`, { content: msg.content })
      setMessages((prev) => prev.map((m, i) => (i === index ? { ...m, content: msg.content } : m)))
      setInput(msg.content)
      textareaRef.current?.focus()
    } catch {
      toast.error('Failed to edit message')
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (slashMatches.length > 0 && e.key === 'Enter') { e.preventDefault(); runSlash(slashMatches[0]); return }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() }
  }

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return; e.target.value = ''
    const reader = new FileReader()
    const type: Attachment['type'] = file.type.startsWith('image/') ? 'image' : file.type === 'application/pdf' ? 'pdf' : 'text'
    reader.onload = () => setAttachment({ type, name: file.name, base64: reader.result as string, preview: type === 'image' ? reader.result as string : undefined })
    reader.readAsDataURL(file)
  }

  const shareSession = async () => {
    if (!activeSession) return
    try { const { data } = await api.post(`/chat/sessions/${activeSession.id}/share`); await navigator.clipboard.writeText(`${window.location.origin}/share/${data.token}`); toast.success('Share link copied!') }
    catch { toast.error('Failed to share') }
  }

  const exportConversation = () => {
    if (!messages.length) return
    const title = activeSession?.title || 'conversation'
    const md = messages
      .filter(m => m.role !== 'system')
      .map(m => `## ${m.role === 'user' ? 'You' : 'HexaLLM'}\n\n${m.content}`)
      .join('\n\n---\n\n')
    const blob = new Blob([`# ${title}\n\n${md}`], { type: 'text/markdown' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob)
    a.download = `${title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.md`; a.click()
  }

  // ── Insert math delimiters at cursor ───────────────────────────────────
  const insertMath = () => {
    const ta = textareaRef.current
    if (!ta) return
    const start = ta.selectionStart
    const end = ta.selectionEnd
    const sel = input.slice(start, end)
    const wrapped = sel ? `$$${sel}$$` : '$$  $$'
    const cursorPos = sel ? start + wrapped.length - 2 : start + 3
    setInput(input.slice(0, start) + wrapped + input.slice(end))
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(cursorPos, cursorPos) })
  }

  // ── Voice input (record → server-side Whisper transcription) ───────────
  const toggleVoice = async () => {
    // Second click stops the recording, which fires onstop → upload + transcribe.
    if (listening) { try { mediaRecorderRef.current?.stop() } catch {} return }
    if (transcribing) return
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error('Voice input isn’t supported in this browser.'); return
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (e: any) {
      toast.error(
        e?.name === 'NotAllowedError' ? 'Microphone blocked. Allow mic access for this site and try again.'
        : e?.name === 'NotFoundError' ? 'No microphone was found.'
        : 'Could not access the microphone.')
      return
    }
    mediaStreamRef.current = stream
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
      .find(t => (window as any).MediaRecorder?.isTypeSupported?.(t)) || ''
    let mr: MediaRecorder
    try { mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined) }
    catch { stream.getTracks().forEach(t => t.stop()); toast.error('Voice recording is unavailable in this browser.'); return }

    audioChunksRef.current = []
    mr.ondataavailable = (e) => { if (e.data && e.data.size) audioChunksRef.current.push(e.data) }
    mr.onerror = () => { mediaStreamRef.current?.getTracks().forEach(t => t.stop()); if (mountedRef.current) setListening(false) }
    mr.onstop = async () => {
      mediaStreamRef.current?.getTracks().forEach(t => t.stop())
      mediaStreamRef.current = null
      if (mountedRef.current) setListening(false)
      const blob = new Blob(audioChunksRef.current, { type: mr.mimeType || 'audio/webm' })
      if (!blob.size) return
      if (mountedRef.current) setTranscribing(true)
      try {
        const ext = (mr.mimeType || '').includes('mp4') ? 'mp4' : (mr.mimeType || '').includes('ogg') ? 'ogg' : 'webm'
        const fd = new FormData()
        fd.append('file', blob, `voice.${ext}`)
        const tok = localStorage.getItem('token')
        const headers: Record<string, string> = {}
        if (tok) headers.Authorization = `Bearer ${tok}`
        // Raw fetch (not the axios instance) so the browser sets the multipart boundary.
        const resp = await fetch(`${baseURL}/transcribe`, { method: 'POST', headers, body: fd })
        if (!resp.ok) {
          let detail = 'Transcription failed'
          try { detail = (await resp.json()).detail || detail } catch {}
          throw new Error(detail)
        }
        const { text } = await resp.json()
        const t = (text || '').trim()
        if (!t) { toast('No speech detected'); return }
        if (mountedRef.current) setInput(prev => (prev.trim() ? `${prev.trim()} ${t}` : t))
      } catch (e: any) {
        toast.error(e?.message || 'Transcription failed. Please try again.')
      } finally {
        if (mountedRef.current) setTranscribing(false)
      }
    }

    try { mr.start() } catch { stream.getTracks().forEach(t => t.stop()); if (mountedRef.current) setListening(false); return }
    mediaRecorderRef.current = mr
    if (mountedRef.current) setListening(true)
  }

  const transcribeBlob = async (blob: Blob, mimeType: string): Promise<string> => {
    const ext = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('ogg') ? 'ogg' : 'webm'
    const fd = new FormData()
    fd.append('file', blob, `voice.${ext}`)
    const tok = localStorage.getItem('token')
    const headers: Record<string, string> = {}
    if (tok) headers.Authorization = `Bearer ${tok}`
    const resp = await fetch(`${baseURL}/transcribe`, { method: 'POST', headers, body: fd })
    if (!resp.ok) {
      let detail = 'Transcription failed'
      try { detail = (await resp.json()).detail || detail } catch {}
      throw new Error(detail)
    }
    const { text } = await resp.json()
    return (text || '').trim()
  }

  // ── Voice mode loop ─────────────────────────────────────────────────────
  const voicePlayNext = () => {
    if (voiceAudioRef.current) return
    const item = voiceQueueRef.current.shift()
    if (!item) {
      setVoiceSpeaking(false)
      voiceResumeRef.current()
      return
    }
    voiceAudioRef.current = item.el
    setVoiceSpeaking(true)
    voicePauseMic()
    item.el.play().catch(() => {})
    item.el.onended = () => {
      item.close()
      URL.revokeObjectURL(item.el.src)
      voiceAudioRef.current = null
      voicePlayNext()
    }
  }

  // Progressive playback: feed the streamed mp3 chunks into a MediaSource so
  // the voice starts as soon as the first bytes arrive instead of waiting for
  // the whole file. Falls back to blob playback when MSE isn't available.
  const streamTtsInto = (resp: Response) => {
    let ms: MediaSource
    try { ms = new MediaSource() } catch { return }
    const url = URL.createObjectURL(ms)
    const player = new Audio(url)
    const item = { el: player, close: () => { try { (ms as unknown as { close(): void }).close() } catch {} } }
    voiceQueueRef.current.push(item)
    voicePlayNext()
    ms.addEventListener('sourceopen', () => {
      let sb: SourceBuffer | null = null
      try { sb = ms.addSourceBuffer('audio/mpeg') } catch { item.close(); URL.revokeObjectURL(url); return }
      const reader = resp.body!.getReader()
      const pump = async () => {
        try {
          const { done, value } = await reader.read()
          if (done) {
            if (ms.readyState === 'open') ms.endOfStream()
            return
          }
          if (sb!.updating) await new Promise((r) => sb!.addEventListener('updateend', r, { once: true }))
          sb!.appendBuffer(value)
          pump()
        } catch { item.close() }
      }
      pump()
    })
  }

  const speakText = async (text: string) => {
    if (!voiceModeRef.current) return
    const clean = text.replace(/[#*`_~>\[\]|]/g, ' ').replace(/\s+/g, ' ').trim()
    if (!clean) return
    const streaming = !!user?.voice_streaming && typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('audio/mpeg')
    try {
      const tok = localStorage.getItem('token')
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (tok) headers.Authorization = `Bearer ${tok}`
      const voice = user?.voice_name || undefined
      const resp = await fetch(`${baseURL}${streaming ? '/voice/stream' : '/voice/synthesize'}`, {
        method: 'POST', headers, body: JSON.stringify({ text: clean.slice(0, 3000), voice }),
      })
      if (!resp.ok) throw new Error('tts')
      if (streaming) {
        streamTtsInto(resp)
      } else {
        const blob = await resp.blob()
        if (!blob.size) throw new Error('tts')
        const url = URL.createObjectURL(blob)
        voiceQueueRef.current.push({ el: new Audio(url), close: () => {} })
        voicePlayNext()
      }
    } catch {
      // Synthesis failed — don't leave the mic paused forever.
      if (!voiceQueueRef.current.length && !voiceAudioRef.current) voiceResumeRef.current()
    }
  }

  const voicePauseMic = () => {
    if (voiceMicStateRef.current !== 'recording') return
    const v = voiceVadRef.current
    if (v) { cancelAnimationFrame(v.raf); voiceVadRef.current = null }
    try { voiceRecRef.current?.stop() } catch {}
    voiceRecRef.current = null
    voiceChunksRef.current = []
    voiceMicStateRef.current = 'paused'
    setVoiceLive(false)
  }

  const voiceResumeMic = async () => {
    if (!voiceModeRef.current) return
    if (voiceMicStateRef.current === 'recording' || voiceMicStateRef.current === 'transcribing') return
    if (voiceQueueRef.current.length || voiceAudioRef.current) return
    try { await startVoiceMic() } catch {}
  }

  const sendVoiceText = (text: string) => {
    if (!voiceModeRef.current) return
    if (voiceBusyRef.current || voiceSpeaking) {
      voiceHeldTextRef.current += (voiceHeldTextRef.current ? ' ' : '') + text
      setVoiceHeld(true)
      voiceResumeMic()
      return
    }
    voicePauseMic()
    pushText(text)
  }

  const drainVoice = () => {
    if (!voiceModeRef.current || voiceBusyRef.current) return
    const t = voiceHeldTextRef.current.trim()
    if (!t) return
    voiceHeldTextRef.current = ''
    setVoiceHeld(false)
    sendVoiceText(t)
  }

  const finalizeUtterance = () => {
    const v = voiceVadRef.current
    if (v) cancelAnimationFrame(v.raf)
    voiceMicStateRef.current = 'transcribing'
    setVoiceLive(false)
    try { voiceRecRef.current?.stop() } catch {}
  }

  const startVoiceMic = async () => {
    if (voiceMicStateRef.current === 'recording' || voiceMicStateRef.current === 'transcribing') return
    if (!voiceModeRef.current) return
    if (!voiceStreamRef.current) {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        toast.error('Voice mode isn’t supported in this browser.')
        stopVoice()
        return
      }
      try {
        voiceStreamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true })
      } catch (e: any) {
        toast.error(
          e?.name === 'NotAllowedError' ? 'Microphone blocked. Allow mic access and try again.'
          : e?.name === 'NotFoundError' ? 'No microphone was found.'
          : 'Could not access the microphone.')
        stopVoice()
        return
      }
    }
    const stream = voiceStreamRef.current
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
      .find(t => (window as any).MediaRecorder?.isTypeSupported?.(t)) || ''
    let mr: MediaRecorder
    try { mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined) }
    catch { toast.error('Voice recording is unavailable in this browser.'); stopVoice(); return }

    // VAD — energy threshold on the live stream decides when speech starts/ends.
    if (!voiceVadRef.current) {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext
      if (Ctx) {
        try {
          const ctx = new Ctx()
          const src = ctx.createMediaStreamSource(stream)
          const analyser = ctx.createAnalyser()
          analyser.fftSize = 2048
          analyser.smoothingTimeConstant = 0.3
          src.connect(analyser)
          voiceVadRef.current = { raf: 0, analyser, inSpeech: false, said: false, lastSpeechAt: 0, startAt: performance.now() }
        } catch { voiceVadRef.current = null }
      }
    }

    voiceChunksRef.current = []
    mr.ondataavailable = (e) => { if (e.data && e.data.size) voiceChunksRef.current.push(e.data) }
    mr.onerror = () => { voicePauseMic(); voiceResumeMic() }
    mr.onstop = async () => {
      voiceRecRef.current = null
      const vad = voiceVadRef.current
      const blob = new Blob(voiceChunksRef.current, { type: mr.mimeType || 'audio/webm' })
      voiceChunksRef.current = []
      const hadSpeech = !!(vad && vad.said)
      voiceVadRef.current = null
      let text = ''
      if (blob.size && hadSpeech && voiceModeRef.current) {
        try { text = await transcribeBlob(blob, mr.mimeType || 'audio/webm') } catch { toast.error('Could not understand that — try again') }
      }
      if (!voiceModeRef.current) return
      if (text) sendVoiceText(text)
      else voiceResumeMic()
    }

    try { mr.start() } catch { voicePauseMic(); voiceResumeMic(); return }
    voiceRecRef.current = mr
    voiceMicStateRef.current = 'recording'
    setVoiceLive(true)

    // VAD pump: watch RMS; finalize the utterance after ~1.3s of silence
    // (or 25s of continuous speech, so Whisper never gets a monster file).
    const vad = voiceVadRef.current
    if (vad) {
      const loop = () => {
        if (voiceMicStateRef.current !== 'recording' || !voiceModeRef.current) return
        const a = vad.analyser
        const now = performance.now()
        if (a) {
          const buf = new Float32Array(a.fftSize)
          a.getFloatTimeDomainData(buf)
          let sum = 0
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
          const rms = Math.sqrt(sum / buf.length)
          if (rms > 0.008) {
            if (!vad.inSpeech) vad.inSpeech = true
            vad.said = true
            vad.lastSpeechAt = now
          } else if (vad.inSpeech) {
            vad.inSpeech = false
            vad.lastSpeechAt = now
          }
          if (vad.said && now - vad.lastSpeechAt > 1300 && now - vad.startAt > 1500) { finalizeUtterance(); return }
          if (vad.said && now - vad.startAt > 25000) { finalizeUtterance(); return }
        }
        vad.raf = requestAnimationFrame(loop)
      }
      vad.raf = requestAnimationFrame(loop)
    }
  }

  const startVoiceMode = async () => {
    if (voiceMode) return
    voiceModeRef.current = true
    setVoiceMode(true)
    setVoiceHeld(false)
    await startVoiceMic()
    toast('Voice mode on — just talk, and replies are spoken back.')
  }

  const stopVoiceTts = () => {
    voiceQueueRef.current.forEach(i => { try { i.el.pause() } catch {} i.close(); URL.revokeObjectURL(i.el.src) })
    voiceQueueRef.current = []
    if (voiceAudioRef.current) {
      try { voiceAudioRef.current.pause() } catch {}
      voiceAudioRef.current = null
    }
    setVoiceSpeaking(false)
    voiceResumeMic()
  }

  const stopVoice = () => {
    voiceModeRef.current = false
    setVoiceMode(false)
    setVoiceHeld(false)
    voiceHeldTextRef.current = ''
    stopVoiceTts()
    const v = voiceVadRef.current
    if (v) { cancelAnimationFrame(v.raf); voiceVadRef.current = null }
    try { voiceRecRef.current?.stop() } catch {}
    voiceRecRef.current = null
    voiceChunksRef.current = []
    voiceMicStateRef.current = 'off'
    voiceStreamRef.current?.getTracks().forEach(t => t.stop())
    voiceStreamRef.current = null
    setVoiceLive(false)
  }

  // Keep the freshest voice callbacks reachable from doStream's closures.
  voiceSpeakRef.current = speakText
  voiceResumeRef.current = voiceResumeMic
  voiceDrainRef.current = drainVoice

  const applyTemplate = (t: Template) => { setSystemPrompt(t.content); setShowSystem(true); setShowTemplates(false); if (model !== CUSTOM_VARIANT_ID) setModel(CUSTOM_VARIANT_ID) }
  const saveTemplate = async () => {
    if (!newTemplateName.trim() || !systemPrompt.trim()) return
    try { const { data } = await api.post('/templates', { name: newTemplateName.trim(), content: systemPrompt }); setTemplates(t => [data, ...t]); setNewTemplateName(''); toast.success('Template saved!') } catch { toast.error('Failed to save') }
  }
  const deleteTemplate = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation(); await api.delete(`/templates/${id}`); setTemplates(t => t.filter(x => x.id !== id))
  }

  const isStreaming = streamPhase !== 'idle' || sending

  const onModelChange = (m: string) => {
    setModel(m)
    if (activeSession) {
      api.patch(`/chat/sessions/${activeSession.id}`, { model_name: m }).catch(() => {})
      updateSession(activeSession.id, { model_name: m })
    }
  }

  const pickSuggestion = (s: string) => {
    setInput(s)
    textareaRef.current?.focus()
  }

  const SLASH_COMMANDS = [
    { name: '/new', label: 'Start a new chat', run: () => { navigate('/chat?new=1') } },
    { name: '/clear', label: 'Clear the composer', run: () => setInput('') },
    { name: '/export', label: 'Export conversation', run: () => exportConversation() },
    { name: '/voice', label: 'Toggle voice mode', run: () => (voiceMode ? stopVoice() : startVoiceMode()) },
    { name: '/system', label: 'Edit system prompt', run: () => setShowSystem(true) },
    { name: '/share', label: 'Copy share link', run: () => shareSession() },
    { name: '/pet', label: 'Toggle the coding pet', run: () => { if (isTauri()) pet.open(); else window.location.href = '/pet' } },
  ]
  const slashQuery = input.startsWith('/') && !input.includes(' ') ? input.slice(1).toLowerCase() : null
  const slashMatches = slashQuery === null ? [] : SLASH_COMMANDS.filter((c) => c.name.slice(1).startsWith(slashQuery))
  const runSlash = (cmd: (typeof SLASH_COMMANDS)[number]) => {
    cmd.run()
    setInput('')
    textareaRef.current?.focus()
  }

  const composer = (
    <div data-templates-panel
      className="w-full rounded-3xl border border-gray-700/50 bg-gray-900/70 light:bg-white/80 backdrop-blur
                 shadow-lg shadow-black/20 focus-within:border-primary-500/60 transition-colors">
      {voiceMode && (
        <div className="flex items-center gap-2 px-3 pt-2.5 text-[11px] text-gray-400">
          {voiceSpeaking ? <Volume2 className="w-3.5 h-3.5 text-cyan-400 animate-pulse flex-shrink-0" />
            : voiceLive ? <AudioLines className="w-3.5 h-3.5 text-cyan-400 animate-pulse flex-shrink-0" />
            : <MicOff className="w-3.5 h-3.5 text-gray-500 flex-shrink-0" />}
          <span className="flex-1 truncate">
            {voiceSpeaking ? 'Speaking…' : voiceLive ? 'Listening — just talk' : 'Mic paused'}
            {voiceHeld && ' · queued'}
          </span>
          <button onClick={stopVoiceTts} className="hover:text-gray-200 transition-colors" title="Stop speaking" aria-label="Stop speaking">
            <Pause className="w-3.5 h-3.5" />
          </button>
          <button onClick={stopVoice} className="hover:text-red-400 transition-colors" title="Exit voice mode" aria-label="Exit voice mode">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {isGuest && guestBlocked ? (
        <div className="max-w-xl mx-auto text-center py-4 px-4">
          <Lock className="w-5 h-5 text-primary-400 mx-auto mb-2" />
          <p className="text-sm text-gray-200 font-medium">You've used today's free guest tokens</p>
          <p className="text-xs text-gray-400 mt-1">Create a free account to keep chatting — plus saved history, file uploads, and image generation.</p>
          <div className="flex items-center justify-center gap-2 mt-3">
            <Link to="/register" className="btn-primary py-1.5 px-4 text-sm">Create free account</Link>
            <Link to="/login" className="btn-ghost py-1.5 px-3 text-sm">Sign in</Link>
          </div>
        </div>
      ) : (
        <>
          <div className="relative flex items-end gap-2 px-3 py-2.5">
            <input ref={fileInputRef} type="file" accept="image/*,.pdf,.txt,.md" className="hidden" onChange={handleFile} />
            {!isGuest && (
              <button onClick={() => fileInputRef.current?.click()} className="btn-ghost p-2 flex-shrink-0" title="Attach file or image" aria-label="Attach file or image">
                <Paperclip className="w-4 h-4" />
              </button>
            )}
            <button onClick={() => (voiceMode ? stopVoice() : startVoiceMode())} className={clsx('btn-ghost p-2 flex-shrink-0 transition-colors', voiceMode && 'text-cyan-400 bg-cyan-900/30')} title={voiceMode ? 'Exit voice mode' : 'Voice mode — talk, and hear replies spoken'}>
              <AudioLines className={clsx('w-4 h-4', voiceLive && 'animate-pulse')} />
            </button>
            <button onClick={toggleVoice} disabled={transcribing} className={clsx('btn-ghost p-2 flex-shrink-0 transition-colors', listening && 'text-red-400 bg-red-900/20', transcribing && 'opacity-60 cursor-not-allowed')} title={transcribing ? 'Transcribing…' : listening ? 'Stop recording' : 'Voice input (Whisper)'}>
              {transcribing ? <Loader2 className="w-4 h-4 animate-spin" /> : listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <button onClick={insertMath} className="btn-ghost p-2 flex-shrink-0 text-indigo-400 hover:text-cyan-300 transition-colors" title="Insert math ($$ ... $$)" aria-label="Insert math ($$ ... $$)">
              <Sigma className="w-4 h-4" />
            </button>
            {slashMatches.length > 0 && (
              <div className="absolute bottom-full left-0 right-0 mb-2 rounded-xl border border-gray-800 bg-gray-900 shadow-xl overflow-hidden">
                {slashMatches.map((cmd) => (
                  <button key={cmd.name} onClick={() => runSlash(cmd)}
                    className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-gray-800">
                    <span className="font-mono text-primary-400">{cmd.name}</span>
                    <span className="text-gray-400">{cmd.label}</span>
                  </button>
                ))}
              </div>
            )}
            <textarea
              ref={textareaRef} value={input} onChange={e => setInput(e.target.value)} onKeyDown={handleKeyDown}
              placeholder={voiceMode ? (voiceSpeaking ? 'Speaking…' : 'Voice mode — just talk') : listening ? 'Recording… click the mic to stop' : transcribing ? 'Transcribing…' : messages.length === 0 ? 'What would you like to know?' : 'Message… (Enter to send, Shift+Enter for newline)'}
              rows={1} style={{ maxHeight: '200px' }} className="input flex-1 resize-none leading-relaxed"
            />
            {isStreaming ? (
              <button onClick={stopGeneration} className="btn-danger px-3 py-2.5 flex-shrink-0">
                <Square className="w-4 h-4 fill-current" />
              </button>
            ) : (
              <button onClick={sendMessage} disabled={!input.trim()} className="btn-primary px-3 py-2.5 flex-shrink-0">
                <Send className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Chips row */}
          <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2.5">
            {variants.filter(v => v.ready).map(v => {
              const Icon = VARIANT_ICONS[v.id] || Sparkles
              return (
                <button key={v.id} onClick={() => onModelChange(v.id)}
                  className={clsx('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border transition-colors',
                    model === v.id ? 'bg-primary-900/40 border-primary-700 text-primary-200' : 'bg-gray-900 border-gray-800 text-gray-400 hover:border-gray-700')}>
                  <Icon className="w-3 h-3" />{v.label}
                </button>
              )
            })}
            {hubModels.length > 0 && (
              <select value={model} onChange={(e) => onModelChange(e.target.value)}
                className="bg-gray-900 border border-gray-800 rounded-md px-1.5 py-1 text-xs text-gray-400 focus:outline-none">
                <optgroup label="Model Hub">
                  {hubModels.map((m) => <option key={m.slug} value={`custom:${m.slug}`}>{m.name}</option>)}
                </optgroup>
              </select>
            )}
            {pluginModels.length > 0 && (
              <select value={model} onChange={(e) => onModelChange(e.target.value)}
                className="bg-gray-900 border border-gray-800 rounded-md px-1.5 py-1 text-xs text-gray-400 focus:outline-none">
                <optgroup label="Plugin adapters">
                  {pluginModels.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </optgroup>
              </select>
            )}
            {hasRawAccess && ollamaModels.length > 0 && (
              <select value={model} onChange={(e) => onModelChange(e.target.value)}
                className="bg-gray-900 border border-gray-800 rounded-md px-1.5 py-1 text-xs text-gray-400 focus:outline-none">
                <optgroup label="Models (direct)">
                  {ollamaModels.map((m) => <option key={m} value={m}>{m}</option>)}
                </optgroup>
              </select>
            )}
            {!isGuest && (
              <button onClick={() => setWebSearch(w => !w)} title={webSearch ? 'Web search on' : 'Web search off'}
                className={clsx('inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border transition-colors',
                  webSearch ? 'bg-primary-900/40 text-primary-300 border-primary-700' : 'bg-gray-900 border-gray-800 text-gray-400 hover:border-gray-700')}>
                <Globe className="w-3.5 h-3.5" /><span className="hidden sm:inline">Web</span>
              </button>
            )}
            {!isGuest && (
              <button onClick={() => setShowTemplates(!showTemplates)} className="btn-ghost text-xs gap-1 p-1.5" title="Prompt templates" aria-label="Prompt templates">
                <BookMarked className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Templates</span>
              </button>
            )}
            {(model === CUSTOM_VARIANT_ID || !model.startsWith('hex-')) && (
              <button onClick={() => setShowSystem(!showSystem)} className="btn-ghost text-xs gap-1 p-1.5">
                <ChevronDown className={clsx('w-3 h-3 transition-transform', showSystem && 'rotate-180')} />
                <span className="hidden sm:inline">System</span>
              </button>
            )}
            {(model === CUSTOM_VARIANT_ID || !model.startsWith('hex-')) && (
              <button onClick={() => setShowPersonality(!showPersonality)} className="btn-ghost text-xs gap-1 p-1.5 relative" title="Personality" aria-label="Personality">
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Personality</span>
                {personalityActive(personality) && <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-primary-400" />}
              </button>
            )}
            {hasRawAccess && (
              <button onClick={() => setShowAdvanced(!showAdvanced)} className={clsx('btn-ghost text-xs gap-1 p-1.5', showAdvanced && 'bg-primary-900/30')} title="Advanced Ollama params" aria-label="Advanced Ollama params">
                <Sliders className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Params</span>
                {Object.keys(ollamaOptions).length > 0 && <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-primary-400" />}
              </button>
            )}
            {messages.length > 0 && (
              <button onClick={exportConversation} className="btn-ghost p-1.5 ml-auto" title="Export as Markdown" aria-label="Export as Markdown">
                <Download className="w-4 h-4" />
              </button>
            )}
            <div className="relative">
              <button onClick={async () => {
                if (promptOptions.length === 0) {
                  try {
                    const { data } = await api.get('/prompts', { params: { mine_only: true } })
                    setPromptOptions(data.prompts || [])
                  } catch { toast.error('Failed to load prompts') }
                }
                setShowPrompts((v) => !v)
              }} className="btn-ghost p-1.5" title="Insert saved prompt" aria-label="Insert saved prompt">
                <BookMarked className="w-4 h-4" />
              </button>
              {showPrompts && (
                <div className="absolute bottom-full right-0 mb-2 w-72 max-h-64 overflow-y-auto rounded-xl border border-gray-800 bg-gray-900 shadow-xl z-20">
                  {promptOptions.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-gray-500">No saved prompts.</p>
                  ) : promptOptions.map((p) => (
                    <button key={p.id} onClick={() => { setInput(p.content); setShowPrompts(false); textareaRef.current?.focus() }}
                      className="block w-full px-3 py-2 text-left text-xs hover:bg-gray-800">
                      <span className="block text-gray-200 font-medium truncate">{p.title}</span>
                      <span className="block text-gray-500 truncate">{p.content}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {showTemplates && (
            <div className="mx-3 mb-3 bg-gray-900 border border-gray-700 rounded-xl shadow-2xl p-3 space-y-2">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Saved templates</p>
              {templates.length === 0 && <p className="text-xs text-gray-600">No templates yet.</p>}
              {templates.map((t) => (
                <div key={t.id} onClick={() => applyTemplate(t)} className="flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-gray-800 group">
                  <span className="flex-1 text-sm text-gray-300 truncate">{t.name}</span>
                  <button onClick={(e) => deleteTemplate(t.id, e)} className="opacity-0 group-hover:opacity-100 hover:text-red-400"><X className="w-3 h-3" /></button>
                </div>
              ))}
              {systemPrompt.trim() && (
                <div className="pt-2 border-t border-gray-800 flex gap-2">
                  <input value={newTemplateName} onChange={e => setNewTemplateName(e.target.value)} placeholder="Template name…" className="input text-xs flex-1 py-1" onKeyDown={e => e.key === 'Enter' && saveTemplate()} />
                  <button onClick={saveTemplate} className="btn-primary text-xs px-2 py-1">Save</button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )

  const panels = (
    <>
      {(model === CUSTOM_VARIANT_ID || !model.startsWith('hex-')) && showSystem && (
        <div className="mt-2 rounded-xl border border-gray-800 bg-gray-900/50 p-3">
          <textarea value={systemPrompt} onChange={e => setSystemPrompt(e.target.value)} placeholder="You are a helpful assistant that…" rows={2} className="input text-sm resize-none" />
          <p className="text-xs text-gray-500 mt-1">Custom variant & direct models use this system prompt. Branded variants enforce their own behaviour.</p>
        </div>
      )}
      {!isGuest && (model === CUSTOM_VARIANT_ID || !model.startsWith('hex-')) && showPersonality && (
        <div className="mt-2 rounded-xl border border-gray-800 bg-gray-900/50 p-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-semibold text-gray-300 flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-primary-400" /> Model Personality
            </p>
            <button
              onClick={async () => {
                setSavingPersonality(true)
                try { await api.patch('/auth/me', { ai_personality: personality }); toast.success('Saved as your default personality') }
                catch { toast.error('Could not save') }
                finally { setSavingPersonality(false) }
              }}
              disabled={savingPersonality}
              className="btn-ghost text-xs gap-1 p-1.5 text-gray-400">
              {savingPersonality ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />} Save as default
            </button>
          </div>
          <PersonalitySliders value={personality} onChange={setPersonality} />
          <p className="text-xs text-gray-500 mt-2">Shapes the model's voice and sampling for this chat. Branded variants enforce their own behaviour.</p>
        </div>
      )}
      {hasRawAccess && showAdvanced && (
        <div className="mt-2 rounded-xl border border-gray-800 bg-gray-900/50 p-4">
          <p className="text-xs font-semibold text-gray-300 mb-3 flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-primary-400" /> Advanced Ollama Params
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {[
              { key: 'num_ctx', label: 'Context Length', type: 'number', min: 2048, max: 65536, step: 2048 },
              { key: 'top_k', label: 'Top K', type: 'number', min: 1, max: 100, step: 1 },
              { key: 'repeat_penalty', label: 'Repeat Penalty', type: 'number', min: 0.1, max: 2, step: 0.1 },
              { key: 'frequency_penalty', label: 'Freq Penalty', type: 'number', min: 0, max: 2, step: 0.1 },
              { key: 'presence_penalty', label: 'Presence Penalty', type: 'number', min: 0, max: 2, step: 0.1 },
              { key: 'seed', label: 'Seed (0=random)', type: 'number', min: 0, max: 2147483647, step: 1 },
              { key: 'mirostat', label: 'Mirostat', type: 'select', options: [{value: 0, label: 'Off'}, {value: 1, label: 'Mirostat 1'}, {value: 2, label: 'Mirostat 2'}] },
            ].map(({ key, label, type, min, max, step, options }) => (
              <div key={key}>
                <label className="text-xs text-gray-500 block mb-0.5">{label}</label>
                {type === 'select' ? (
                  <select
                    value={typeof ollamaOptions[key] === 'number' ? ollamaOptions[key] as number : 0}
                    onChange={(e) => setOllamaOptions(o => ({...o, [key]: parseInt(e.target.value)}))}
                    className="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-gray-200 w-full"
                  >
                    {options?.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                ) : (
                  <input
                    type={type} min={min} max={max} step={step}
                    value={typeof ollamaOptions[key] === 'number' ? ollamaOptions[key] as number : ''}
                    onChange={(e) => {
                      const raw = e.target.value
                      if (raw === '') {
                        const next = {...ollamaOptions}; delete next[key]; setOllamaOptions(next)
                      } else {
                        setOllamaOptions(o => ({...o, [key]: type === 'number' ? parseFloat(raw) : raw}))
                      }
                    }}
                    placeholder="Default"
                    className="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-gray-200 w-full"
                  />
                )}
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2 mt-3">
            <button onClick={() => setOllamaOptions({})} className="btn-ghost text-xs px-2 py-1 text-gray-500 hover:text-gray-300">Reset all</button>
            <p className="text-xs text-gray-600">Applies when using direct models. HexaLLM variants ignore these.</p>
          </div>
        </div>
      )}
    </>
  )

  return (
    <div className="flex flex-col h-full">
      {/* Guest trial banner */}
      {isGuest && (
        <div className="px-4 py-2 border-b border-gray-800 bg-gray-900 flex items-center gap-2 flex-wrap text-xs">
          <Sparkles className="w-3.5 h-3.5 text-primary-400 flex-shrink-0" />
          <span className="text-gray-300">
            You're chatting as a guest.{' '}
            {guestRemaining != null
              ? <span className="text-primary-300 font-medium">{guestRemaining.toLocaleString()} free tokens left today.</span>
              : <span className="text-gray-400">Sign in to save chats, attach files, and generate images.</span>}
          </span>
          <span className="flex items-center gap-2 ml-auto">
            <Link to="/login" className="text-gray-400 hover:text-gray-200 transition-colors">Sign in</Link>
            <Link to="/register" className="btn-primary py-1 px-2.5">Create free account</Link>
          </span>
        </div>
      )}

      {/* Composer pinned above the thread (Gemini-style) */}
      {messages.length > 0 && (
        <div className="flex-shrink-0 w-full max-w-3xl mx-auto px-4 pt-4 pb-1">
          {attachment && (
            <div className="flex items-center gap-3 px-3 py-2 mb-2 rounded-xl border border-gray-800 bg-gray-900">
              {attachment.preview ? <img src={attachment.preview} alt="attachment" className="w-10 h-10 object-cover rounded" /> : <FileText className="w-5 h-5 text-gray-500 flex-shrink-0" />}
              <span className="text-xs text-gray-400 flex-1 truncate">{attachment.name}</span>
              <button onClick={() => setAttachment(null)} className="text-gray-600 hover:text-gray-400"><X className="w-4 h-4" /></button>
            </div>
          )}
          {streamError && <ErrorHint>{streamError}</ErrorHint>}
          {composer}
          {panels}
          <button onClick={() => setShowInspector(v => !v)} className="ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border border-gray-800 bg-gray-900 text-gray-400 hover:text-gray-200">
            <SlidersHorizontal className="w-3 h-3" />Details
          </button>
          {showInspector && (
            <div className="mb-2.5 rounded-lg border border-gray-800 bg-gray-950 p-3 text-xs text-gray-400 grid gap-1 sm:grid-cols-3">
              <div><span className="text-gray-500">Model:</span> <span className="text-gray-200">{model}</span></div>
              <div><span className="text-gray-500">Temperature:</span> <span className="text-gray-200">{temperature ?? 'default'}</span></div>
              <div><span className="text-gray-500">Web search:</span> <span className="text-gray-200">{webSearch ? 'on' : 'off'}</span></div>
            </div>
          )}
        </div>
      )}

      {/* Messages / empty state */}
      {messages.length === 0 ? (
        <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto">
          <div className="min-h-full flex flex-col items-center justify-center px-6 py-16">
            <div className="max-w-xl w-full flex flex-col items-center">
              <LogoMark size={64} className="mb-5" />
              {greetingLoading ? (
                <div className="flex flex-col items-center justify-center gap-3 py-6">
                  <span className="inline-block w-5 h-5 border-2 border-gray-600 border-t-primary-400 rounded-full animate-spin" />
                  <span className="text-sm text-gray-500">Thinking of a greeting…</span>
                </div>
              ) : (
                <>
                  <h1 className="text-xl font-medium text-gray-100 leading-relaxed text-center">{greeting}</h1>
                  {continueSession && (
                    <button onClick={() => requestSession(continueSession.id)}
                      className="mt-3 inline-flex items-center gap-2 rounded-full border border-primary-500/40 bg-primary-500/10 hover:bg-primary-500/20 px-4 py-1.5 text-sm text-primary-300 transition-colors">
                      <RotateCcw className="w-3.5 h-3.5" />
                      Continue: {continueSession.title}
                    </button>
                  )}
                  <p className="text-sm text-gray-500 mt-3 max-w-md mx-auto text-center">
                    I'm HexaLLM — code, write, analyze, create. Pick a model and let's get it.
                  </p>
                </>
              )}

              <div className="w-full mt-6">
                {attachment && (
                  <div className="flex items-center gap-3 px-3 py-2 mb-2 rounded-xl border border-gray-800 bg-gray-900">
                    {attachment.preview ? <img src={attachment.preview} alt="attachment" className="w-10 h-10 object-cover rounded" /> : <FileText className="w-5 h-5 text-gray-500 flex-shrink-0" />}
                    <span className="text-xs text-gray-400 flex-1 truncate">{attachment.name}</span>
                    <button onClick={() => setAttachment(null)} className="text-gray-600 hover:text-gray-400"><X className="w-4 h-4" /></button>
                  </div>
                )}
                {streamError && <ErrorHint>{streamError}</ErrorHint>}
                {composer}
                {panels}
              </div>

              <div className="mt-4 w-full"><ExtensionSlot name="chat.empty-state" /></div>

              <div className="mt-5 w-full">
                <p className="text-xs font-medium tracking-wide text-gray-500 uppercase mb-2">
                  {suggestionsPersonal ? 'Recommended for you' : 'Try something'}
                </p>
                <div className="grid sm:grid-cols-2 gap-2 w-full">
                  {suggestions.map((s) => (
                    <button key={s} onClick={() => pickSuggestion(s)}
                      className="text-left rounded-lg border border-gray-800 bg-gray-900 px-4 py-3 text-sm text-gray-300 transition-colors hover:bg-gray-800">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div ref={bottomRef} />
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 relative">
          <div ref={scrollRef} onScroll={onMessagesScroll} className="h-full overflow-y-auto py-6">
            <div className="mx-auto max-w-3xl space-y-6 px-4">
              {messages.map((msg, i) => (
                <MessageBubble
                  key={i} msg={msg} index={i}
                  isLast={i === messages.length - 1}
                  isActive={(streamPhase !== 'idle' || sending) && i === messages.length - 1 && msg.role === 'assistant'}
                  streamPhase={streamPhase} warmingModel={warmingModel} sending={sending}
                  onRegenerate={regenerate}
                  onFork={forkSession}
                  onForkFromHere={forkFromMessage}
                  onBookmark={toggleBookmark}
                  onEdit={editMessage}
                  isCliActive={false}
                  activity={i === messages.length - 1 ? streamActivity : null}
                  activitySince={i === messages.length - 1 ? activitySince : null}
                  reasoningPhase={reasoningPhase && i === messages.length - 1}
                  model={model}
                  onModelChange={onModelChange}
                />
              ))}

              {isStreaming && (
                <div className="flex justify-center">
                  <button onClick={stopGeneration} className="btn-secondary text-xs gap-1.5 py-1.5">
                    <Square className="w-3 h-3 fill-current" />Stop generating
                  </button>
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          </div>
          {showJump && (
            <button onClick={jumpToLatest}
              className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1.5 rounded-full bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-200 text-xs py-1.5 px-3 shadow-lg transition-colors">
              <ChevronDown className="w-3.5 h-3.5" /> Jump to latest
            </button>
          )}
        </div>
      )}
    </div>
  )
}
