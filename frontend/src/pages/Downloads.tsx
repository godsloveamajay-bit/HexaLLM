import { useState, useEffect } from 'react'
import {
  Download, Terminal, Monitor, Smartphone, Package,
  Copy, Check, ChevronRight, Cpu, Apple, Globe, Tag,
  ScrollText, Plus, Wrench, Bug,
} from 'lucide-react'
import { baseURL } from '../lib/api'

const GITHUB_REPO = 'godsloveamajay-bit/hexallm'
const GITHUB_RELEASE_URL = `https://github.com/${GITHUB_REPO}/releases`
const GITHUB_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`

// ── Types ───────────────────────────────────────────────────────────────────

interface LocalItem {
  filename: string
  name: string
  version: string
  description: string
  platform: string
  type: string
  install_cmd: string
  run_cmd: string
  size_bytes: number
}

interface GHAsset {
  name: string
  browser_download_url: string
  size: number
}

interface GHRelease {
  tag_name: string
  assets: GHAsset[]
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function fmtSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true); setTimeout(() => setCopied(false), 2000)
    })
  }
  return (
    <button onClick={copy} className="p-1.5 rounded hover:bg-gray-700 text-gray-500 hover:text-gray-300 transition-colors flex-shrink-0">
      {copied ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  )
}

function CodeLine({ code, label }: { code: string; label?: string }) {
  return (
    <div className="space-y-1">
      {label && <p className="text-xs text-gray-500">{label}</p>}
      <div className="flex items-center gap-2 bg-gray-950 border border-gray-800 rounded-lg px-3 py-2">
        <span className="text-emerald-400 font-mono text-xs flex-1 break-all">{code}</span>
        <CopyButton text={code} />
      </div>
    </div>
  )
}

function DownloadBtn({ href, size, disabled, children }: {
  href?: string; size?: number; disabled?: boolean; children: React.ReactNode
}) {
  if (disabled || !href) {
    return (
      <button disabled className="btn-secondary w-full justify-center text-xs py-1.5 opacity-40 cursor-not-allowed inline-flex gap-1.5">
        {children}
      </button>
    )
  }
  return (
    <a href={href} download className="btn-primary w-full justify-center text-xs py-1.5 inline-flex gap-1.5">
      {children}
      {size !== undefined && <span className="text-primary-300 text-xs opacity-80">({fmtSize(size)})</span>}
    </a>
  )
}

// ── CLI card ─────────────────────────────────────────────────────────────────

function CliCard({ item }: { item: LocalItem }) {
  return (
    <div className="card space-y-5">
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-xl bg-emerald-900/30 border border-emerald-700/40 flex items-center justify-center flex-shrink-0">
          <Terminal className="w-6 h-6 text-emerald-400" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base font-semibold text-gray-100">{item.name}</h2>
            <span className="badge bg-emerald-900/30 text-emerald-400 border border-emerald-800/40">v{item.version}</span>
            <span className="badge bg-gray-800 text-gray-400">Python wheel</span>
          </div>
          <p className="text-sm text-gray-400 mt-1">{item.description}</p>
        </div>
        <a
          href={`${baseURL}/downloads/${encodeURIComponent(item.filename)}`}
          download={item.filename}
          className="btn-primary gap-2 flex-shrink-0 text-sm"
        >
          <Download className="w-4 h-4" />
          Download
          <span className="text-primary-300 text-xs">({fmtSize(item.size_bytes)})</span>
        </a>
      </div>

      <div className="space-y-3">
        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Installation</p>
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-2 bg-gray-900/50 rounded-xl p-3 border border-gray-800">
            <p className="text-xs font-medium text-gray-300 flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5 text-primary-400" />From PyPI
              <span className="ml-auto text-xs text-gray-500">v{item.version}</span>
            </p>
            <CodeLine code={`pip install hexallm==${item.version}`} />
            <p className="text-xs text-gray-600">Already installed? <span className="font-mono text-gray-500">pip install --force-reinstall hexallm=={item.version}</span></p>
          </div>
          <div className="space-y-2 bg-gray-900/50 rounded-xl p-3 border border-gray-800">
            <p className="text-xs font-medium text-gray-300 flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 text-emerald-400" />From downloaded file
            </p>
            <CodeLine code={`pip install ${item.filename}`} />
          </div>
        </div>

        {/* Windows PATH note */}
        <details className="group">
          <summary className="flex items-center gap-1.5 text-xs text-gray-500 cursor-pointer hover:text-gray-300 transition-colors list-none select-none">
            <ChevronRight className="w-3.5 h-3.5 group-open:rotate-90 transition-transform" />
            Windows: <code className="font-mono ml-1">hexallm</code> not found after install?
          </summary>
          <div className="mt-2 space-y-2 pl-5">
            <p className="text-xs text-gray-400">
              pip installs the <code className="font-mono text-gray-300">hexallm</code> command to your user Scripts folder
              (<code className="font-mono text-gray-300">%APPDATA%\Python\Python3XX\Scripts</code>), which isn't on PATH by default.
              Run this once in PowerShell to fix it permanently:
            </p>
            <CodeLine code={`$s = python -c "import sysconfig; print(sysconfig.get_path('scripts', 'nt_user'))"\n[Environment]::SetEnvironmentVariable("PATH", $env:PATH + ";$s", "User")\n$env:PATH += ";$s"`} />
            <p className="text-xs text-gray-500">Open a new PowerShell window and run <code className="font-mono text-emerald-400">hexallm</code>.</p>
          </div>
        </details>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mt-1">Quick start</p>
          <CodeLine code="hexallm login https://ai.hexallm.co.uk --google" label="1a. Connect with Google (opens browser)" />
          <CodeLine code="hexallm login https://ai.hexallm.co.uk" label="1b. Connect with email + password" />
          <CodeLine code="hexallm" label="2. Start the interactive coding session" />
          <CodeLine code="hexallm daemon" label="3. (Optional) Run as a remote-control daemon" />
        </div>
        <details className="group">
          <summary className="flex items-center gap-1.5 text-xs text-gray-500 cursor-pointer hover:text-gray-300 transition-colors list-none select-none mt-1">
            <ChevronRight className="w-3.5 h-3.5 group-open:rotate-90 transition-transform" />
            What can HexaLLM do?
          </summary>
          <ul className="mt-2 pl-5 space-y-1 text-xs text-gray-400 list-disc">
            <li>ReAct agent loop — reasons and acts step-by-step to complete tasks</li>
            <li>
              <span className="text-gray-300">File tools:</span>{' '}
              {['read_file','write_file','patch_file','list_files','search_files'].map(t => (
                <code key={t} className="text-emerald-400 font-mono mr-1">{t}</code>
              ))}
            </li>
            <li>
              <span className="text-gray-300">Shell &amp; git:</span>{' '}
              {['run_command','git_run'].map(t => (
                <code key={t} className="text-emerald-400 font-mono mr-1">{t}</code>
              ))}
            </li>
            <li>
              <span className="text-gray-300">Web &amp; network:</span>{' '}
              {['web_search','fetch_url','ssh_run'].map(t => (
                <code key={t} className="text-emerald-400 font-mono mr-1">{t}</code>
              ))}
            </li>
            <li>Works out of the box in the cloud — no setup, no API key needed</li>
            <li>Optionally run fully local on your own machine, or connect to your <strong>HexaLLM</strong> instance</li>
            <li>Multi-turn memory — remembers context across your session</li>
            <li>Run <code className="text-emerald-400 font-mono">hexallm daemon</code> to let the HexaLLM web UI send tasks to your machine</li>
          </ul>
        </details>
      </div>
    </div>
  )
}

// ── Desktop card ─────────────────────────────────────────────────────────────

interface PlatformEntry {
  label: string
  badge: string
  icon: React.ReactNode
  installHint: string
  assetPattern: RegExp
}

function DesktopCard({ assets, version }: { assets: GHAsset[]; version: string }) {
  const platforms: PlatformEntry[] = [
    {
      label: 'Linux',
      badge: '.deb',
      icon: <Monitor className="w-4 h-4 text-energy-400" />,
      installHint: 'Debian / Ubuntu x86_64. Run: sudo dpkg -i *.deb',
      assetPattern: /amd64\.deb$/i,
    },
    {
      label: 'Windows',
      badge: '.exe',
      icon: <Monitor className="w-4 h-4 text-secondary-400" />,
      installHint: 'Windows 10 / 11 x64 NSIS installer.',
      assetPattern: /x64-setup\.exe$/i,
    },
    {
      label: 'macOS',
      badge: '.dmg',
      icon: <Apple className="w-4 h-4 text-gray-300" />,
      installHint: 'macOS 11+ universal (Intel + Apple Silicon). Drag to Applications.',
      assetPattern: /universal\.dmg$/i,
    },
  ]

  return (
    <div className="card space-y-4">
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-xl bg-primary-900/30 border border-primary-700/40 flex items-center justify-center flex-shrink-0">
          <Monitor className="w-6 h-6 text-primary-400" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base font-semibold text-gray-100">HexaLLM Desktop</h2>
            <span className="badge bg-primary-900/30 text-primary-400 border border-primary-800/40">v{version}</span>
          </div>
          <p className="text-sm text-gray-400 mt-1">
            Native app for macOS, Windows, and Linux — offline model management, local inference.
          </p>
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-3">
        {platforms.map(p => {
          const asset = assets.find(a => p.assetPattern.test(a.name))
          return (
            <div key={p.label} className="bg-gray-900/50 rounded-xl p-3 border border-gray-800 space-y-3">
              <div className="flex items-center gap-2">
                {p.icon}
                <span className="text-sm font-medium text-gray-200">{p.label}</span>
                <span className="badge bg-gray-800 text-gray-500 text-xs ml-auto">{p.badge}</span>
              </div>
              <p className="text-xs text-gray-500">{p.installHint}</p>
              <DownloadBtn href={asset?.browser_download_url} size={asset?.size} disabled={!asset}>
                <Download className="w-3.5 h-3.5" />
                {asset ? 'Download' : 'Building…'}
              </DownloadBtn>
            </div>
          )
        })}
      </div>

      {/* macOS first-open guidance — the app isn't notarized yet, so Gatekeeper
          blocks it with "can't be checked for malicious software". */}
      <div className="flex items-start gap-2.5 rounded-xl border border-energy-700/40 bg-energy-900/10 px-3.5 py-3">
        <Apple className="w-4 h-4 text-energy-400 mt-0.5 flex-shrink-0" />
        <div className="text-xs text-gray-300 space-y-1.5">
          <p className="font-medium text-energy-300">macOS: “can’t be opened / can’t scan for viruses”?</p>
          <p className="text-gray-400">
            The app isn’t Apple-notarized yet, so macOS blocks it on first launch. To open it:
          </p>
          <ul className="list-disc ml-4 space-y-1 text-gray-400">
            <li>Drag <span className="text-gray-200">HexaLLM</span> to Applications, then <span className="text-gray-200">right-click it → Open → Open</span> (only needed once), or</li>
            <li>run this once in Terminal:
              <code className="block mt-1 bg-gray-900 border border-gray-700/60 rounded-lg px-2 py-1 font-mono text-emerald-400 select-all">
                xattr -dr com.apple.quarantine "/Applications/HexaLLM.app"
              </code>
            </li>
          </ul>
          <p className="text-gray-500">It’s safe — this just clears the “downloaded from the internet” quarantine flag.</p>
        </div>
      </div>

      <details className="group">
        <summary className="flex items-center gap-1.5 text-xs text-gray-500 cursor-pointer hover:text-gray-300 transition-colors list-none select-none">
          <ChevronRight className="w-3.5 h-3.5 group-open:rotate-90 transition-transform" />
          All release assets on GitHub
        </summary>
        <div className="mt-2 pl-5">
          <a href={GITHUB_RELEASE_URL} target="_blank" rel="noopener noreferrer"
            className="text-xs text-primary-400 hover:text-primary-300 flex items-center gap-1.5">
            <Globe className="w-3 h-3" />{GITHUB_RELEASE_URL}
          </a>
        </div>
      </details>
    </div>
  )
}

// ── Mobile card ───────────────────────────────────────────────────────────────

function MobileCard({ assets, version }: { assets: GHAsset[]; version: string }) {
  const androidAsset = assets.find(a => /android\.apk$/i.test(a.name))

  return (
    <div className="card space-y-4">
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-xl bg-primary-900/30 border border-primary-700/40 flex items-center justify-center flex-shrink-0">
          <Smartphone className="w-6 h-6 text-primary-400" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base font-semibold text-gray-100">HexaLLM Mobile</h2>
            <span className="badge bg-primary-900/30 text-primary-400 border border-primary-800/40">v{version}</span>
          </div>
          <p className="text-sm text-gray-400 mt-1">
            Chat with your models on the go. Available on iOS and Android.
          </p>
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        <div className="bg-gray-900/50 rounded-xl p-3 border border-gray-800 space-y-3">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-green-400" />
            <span className="text-sm font-medium text-gray-200">Android</span>
            <span className="badge bg-gray-800 text-gray-500 text-xs ml-auto">.apk</span>
          </div>
          <p className="text-xs text-gray-500">Requires Android 7.0+. Enable "Install unknown apps" first.</p>
          <DownloadBtn href={androidAsset?.browser_download_url} size={androidAsset?.size} disabled={!androidAsset}>
            <Download className="w-3.5 h-3.5" />
            {androidAsset ? 'Download APK' : 'Building…'}
          </DownloadBtn>
        </div>
        <div className="bg-gray-900/50 rounded-xl p-3 border border-gray-800 space-y-3">
          <div className="flex items-center gap-2">
            <Apple className="w-4 h-4 text-gray-300" />
            <span className="text-sm font-medium text-gray-200">iOS</span>
            <span className="badge bg-gray-800 text-gray-500 text-xs ml-auto">App Store</span>
          </div>
          <p className="text-xs text-gray-600">Requires iOS 14+. Submit via Xcode with Apple Developer account.</p>
          <DownloadBtn disabled>
            <Download className="w-3.5 h-3.5" />Coming soon
          </DownloadBtn>
        </div>
      </div>
    </div>
  )
}

// ── Changelog ─────────────────────────────────────────────────────────────────

type ChangeType = 'new' | 'improved' | 'fixed'

interface ChangeEntry {
  type: ChangeType
  text: string
}

interface Release {
  version: string
  date: string
  summary: string
  changes: ChangeEntry[]
}

const CHANGELOG: Release[] = [
  {
    version: '15.38.7',
    date: '2026-12-18',
    summary: 'Agents can use live time, weather and public web pages, and generated tools can opt into network access.',
    changes: [
      { type: 'new', text: 'Added get_time, get_weather and SSRF-protected fetch_url agent tools, enabled by default in Agents, Workflows and Personas' },
      { type: 'new', text: 'Generated tools now have a per-tool network toggle; outbound access stays off until you enable it' },
      { type: 'improved', text: 'Weather uses Open-Meteo and public URL fetches block local/private addresses, credentials and redirects to non-public hosts' },
    ],
  },
  {
    version: '15.38.6',
    date: '2026-12-17',
    summary: 'Video generation now produces real narrated videos instead of showing prompt text.',
    changes: [
      { type: 'fixed', text: 'json2video generation uses the reels API to turn prompts into narrated picture videos instead of rendering the prompt as on-screen text' },
      { type: 'improved', text: 'Video duration choices match json2video reel lengths, and the UI shows the 100-credit cost per video' },
    ],
  },
  {
    version: '15.38.5',
    date: '2026-12-17',
    summary: 'Puter is removed from generation flows, plugin self-tests run cleanly on CI, and setup hints are clearer.',
    changes: [
      { type: 'improved', text: 'Image, chat and video generation are fully server-side; Puter is no longer used or bundled in the app' },
      { type: 'fixed',    text: 'Plugin self-tests create the audit tables first and the sandbox falls back to a writable temp directory, so backend CI passes on a fresh host' },
      { type: 'fixed',    text: 'Sandboxed plugin calls work when Docker is available (plugin/data dirs are mounted and the runner path is container-relative); CI self-tests use the subprocess mode deterministically' },
      { type: 'fixed',    text: 'Backend CI installs the workflow scheduler dependency so the test suite can start the app on a clean runner' },
      { type: 'improved', text: 'Settings explains how to resolve “not configured” features and accepts Markdown chat imports' },
    ],
  },
  {
    version: '15.38.2',
    date: '2026-12-16',
    summary: 'More setup/status fixes and polish for video generation and self-hosting.',
    changes: [
      { type: 'improved', text: 'Settings shows live video-generation readiness and the active API endpoint so misconfiguration is visible' },
      { type: 'fixed',    text: 'Video generation handles timeouts/best-effort prompt enhancement and falls back cleanly when direct download is blocked' },
      { type: 'improved', text: 'Self-host/dev compose defaults and OpenAI endpoint hints now match the actual API paths' },
    ],
  },
  {
    version: '15.38.1',
    date: '2026-12-16',
    summary: 'Bug fixes for video generation, desktop updates, and app configuration.',
    changes: [
      { type: 'fixed',    text: 'Video generation now validates json2video responses, surfaces API/key errors clearly, and times out cleanly instead of hanging' },
      { type: 'fixed',    text: 'Desktop Updates shows real checking/found/installed/error status (no silent “up to date” on failure) and shows the active API connection' },
      { type: 'fixed',    text: 'Chat/settings fixes: ZIP export downloads correctly, guest mode avoids auth-only calls, and broken icon imports no longer crash pages' },
      { type: 'improved', text: 'Self-host/web config defaults to same-origin /api/v1 and compose/env templates include JSON2VIDEO_API_KEY and related server settings' },
    ],
  },
  {
    version: '15.38.0',
    date: '2026-12-16',
    summary: 'Video generation moved to json2video, and the desktop updater now surfaces updates properly.',
    changes: [
      { type: 'improved', text: 'Video generation uses json2video on the server (JSON2VIDEO_API_KEY)' },
      { type: 'fixed',    text: 'macOS updater bundles are published with a signed arch-named asset and the latest.json manifest includes darwin-aarch64, so in-app updates work' },
      { type: 'improved', text: 'The desktop app checks for updates on launch and shows install/restart status in Settings → Updates' },
    ],
  },
  {
    version: '15.37.3',
    date: '2026-12-13',
    summary: 'Desktop packaging fixes so 15.37 ships for Linux, Windows and macOS.',
    changes: [
      { type: 'fixed',    text: 'Windows builds now name the embedded backend with its .exe suffix so Tauri can find and bundle it' },
      { type: 'fixed',    text: 'macOS builds enable the private-API feature needed for the transparent desktop pet window, so the Rust crate compiles again' },
      { type: 'fixed',    text: 'Linux builds no longer link the PipeWire-based screen-capture backend, which required newer headers than Ubuntu 22.04 ships; screen capture is disabled there with a clear message' },
    ],
  },
  {
    version: '15.37.0',
    date: '2026-12-13',
    summary: 'The desktop app now runs entirely on its own — only model requests reach the network.',
    changes: [
      { type: 'new',      text: 'The macOS, Windows and Linux apps bundle their own backend and launch it on start-up, so chats, uploads, plugins and settings are stored locally in your app-data folder instead of relying on the hosted site' },
      { type: 'improved', text: 'The desktop app connects to that local backend automatically, so signing in and chatting no longer depend on ai.hexallm.co.uk being reachable — only the model host (Ollama, vLLM, or a remote API) needs to be up' },
      { type: 'improved', text: 'Voice input works out of the box in the desktop build via a bundled on-device Whisper transcriber' },
    ],
  },
  {
    version: '15.36.0',
    date: '2026-11-28',
    summary: 'Prompt templates support fill-in variables.',
    changes: [
      { type: 'new',      text: 'Prompt templates now accept {{variables}} — fill them in before sending instead of editing the template each time' },
    ],
  },
  {
    version: '15.35.0',
    date: '2026-11-28',
    summary: 'The playful slang voice reaches more of the site.',
    changes: [
      { type: 'improved', text: 'The slang copy pass now covers more pages beyond auth and chat' },
    ],
  },
  {
    version: '15.34.0',
    date: '2026-11-28',
    summary: 'Install HexaLLM as an app from the browser.',
    changes: [
      { type: 'new',      text: 'A native-feeling PWA install prompt invites you to add HexaLLM to your home screen or desktop' },
    ],
  },
  {
    version: '15.33.0',
    date: '2026-11-28',
    summary: 'Slang-toned copy across sign-in, chat, settings and landing.',
    changes: [
      { type: 'improved', text: 'Auth, chat, settings and the landing page adopt the playful slang voice' },
    ],
  },
  {
    version: '15.32.0',
    date: '2026-11-28',
    summary: 'Opt-in playful slang error mode, site-wide.',
    changes: [
      { type: 'new',      text: 'A "playful slang" error mode can be toggled in Settings and applies across the whole app' },
      { type: 'improved', text: 'Error wording gets a friendlier, in-character voice everywhere instead of just the auth screens' },
    ],
  },
  {
    version: '15.31.0',
    date: '2026-11-28',
    summary: 'Slang-styled sign-in errors.',
    changes: [
      { type: 'new',      text: 'Auth errors use custom slang lines like "Never heard of you." instead of generic messages' },
    ],
  },
  {
    version: '15.30.0',
    date: '2026-11-28',
    summary: 'A friendly offline fallback and a smarter service worker.',
    changes: [
      { type: 'improved', text: 'The app opens to a friendly offline page and precaches its assets via an injected service worker, so it still loads without a network' },
    ],
  },
  {
    version: '15.29.0',
    date: '2026-11-19',
    summary: 'A server-side video generation provider.',
    changes: [
      { type: 'new',      text: 'Video generation can use a server-side Pollinations provider (requires POLLINATIONS_API_KEY)' },
    ],
  },
  {
    version: '15.27.0',
    date: '2026-11-19',
    summary: 'Branch a conversation into alternate directions.',
    changes: [
      { type: 'new',      text: 'Track conversation branches so you can explore an alternate path from any message' },
    ],
  },
  {
    version: '15.26.1',
    date: '2026-11-18',
    summary: 'The desktop pet looks alive.',
    changes: [
      { type: 'improved', text: 'The pet overlays eyes follow your cursor and it reacts to hover with animations' },
    ],
  },
  {
    version: '15.26.0',
    date: '2026-11-18',
    summary: 'An interactive desktop pet overlay.',
    changes: [
      { type: 'new',      text: 'The floating desktop companion becomes interactive — hover reactions and cursor-following' },
    ],
  },
  {
    version: '15.25.1',
    date: '2026-11-18',
    summary: 'Version bump following the desktop agent release.',
    changes: [
      { type: 'improved', text: 'Version bump and stability updates for the desktop agent series' },
    ],
  },
  {
    version: '15.25.0',
    date: '2026-11-18',
    summary: 'The desktop agent can drive a browser.',
    changes: [
      { type: 'new',      text: 'Browser automation is exposed to the desktop agent — navigate, click and read pages' },
    ],
  },
  {
    version: '15.24.0',
    date: '2026-11-18',
    summary: 'The desktop agent can see your screen.',
    changes: [
      { type: 'new',      text: 'Screen capture and vision let the desktop agent watch the screen to guide computer-use tasks' },
    ],
  },
  {
    version: '15.23.0',
    date: '2026-11-18',
    summary: 'A Codex-style agent that can use your computer.',
    changes: [
      { type: 'new',      text: 'A desktop computer-use agent can act on your machine — files, shell, keyboard/mouse and connected devices — with your approval' },
    ],
  },
  {
    version: '15.22.0',
    date: '2026-11-17',
    summary: 'A floating desktop pet companion.',
    changes: [
      { type: 'new',      text: 'A Codex-style "pet" overlay shows the agent status while it works' },
    ],
  },
  {
    version: '15.21.0',
    date: '2026-11-17',
    summary: 'A dedicated Code workspace in the desktop app.',
    changes: [
      { type: 'new',      text: 'The desktop app gains a Code workspace for agent-driven coding tasks with file and shell access' },
    ],
  },
  {
    version: '15.20.0',
    date: '2026-11-17',
    summary: 'A remote terminal for connected CLI machines.',
    changes: [
      { type: 'new',      text: 'Open a remote terminal to a machine running the HexaLLM CLI daemon directly from the web UI' },
    ],
  },
  {
    version: '15.19.0',
    date: '2026-11-17',
    summary: 'A remote file browser for connected CLI machines.',
    changes: [
      { type: 'new',      text: 'Browse the files of a connected CLI machine from the web UI' },
    ],
  },
  {
    version: '15.18.0',
    date: '2026-11-14',
    summary: 'Accessibility labels and visible focus styles.',
    changes: [
      { type: 'improved', text: 'Added ARIA labels and clear focus styles across interactive controls' },
    ],
  },
  {
    version: '15.17.0',
    date: '2026-11-14',
    summary: 'Edit a sent message and regenerate.',
    changes: [
      { type: 'new',      text: 'Edit any message you sent and regenerate the reply from the edited version' },
    ],
  },
  {
    version: '15.16.0',
    date: '2026-11-14',
    summary: 'Skeleton loaders instead of blank flashes.',
    changes: [
      { type: 'improved', text: 'Knowledge, Bookmarks and Prompts show loading skeletons while data arrives' },
    ],
  },
  {
    version: '15.15.0',
    date: '2026-11-14',
    summary: 'Stronger sign-up and prompt-sending validation.',
    changes: [
      { type: 'improved', text: 'Stricter, clearer validation when creating an account and when sending a prompt' },
    ],
  },
  {
    version: '15.14.0',
    date: '2026-11-14',
    summary: 'Fork a conversation from any message.',
    changes: [
      { type: 'new',      text: 'Fork a chat from a given message to explore an alternate direction without losing the original' },
    ],
  },
  {
    version: '15.13.0',
    date: '2026-11-14',
    summary: 'Reprocess knowledge documents.',
    changes: [
      { type: 'new',      text: 'Reprocess an uploaded knowledge document after changing chunking or embedding settings' },
    ],
  },
  {
    version: '15.12.0',
    date: '2026-11-14',
    summary: 'Insert saved prompts into the composer.',
    changes: [
      { type: 'new',      text: 'Insert a saved prompt into the chat composer in one click' },
    ],
  },
  {
    version: '15.11.0',
    date: '2026-11-14',
    summary: 'A page for your bookmarked messages.',
    changes: [
      { type: 'new',      text: 'A Bookmarks page lists every message you have saved' },
    ],
  },
  {
    version: '15.10.0',
    date: '2026-11-14',
    summary: 'Bookmark individual messages.',
    changes: [
      { type: 'new',      text: 'Save individual chat messages as bookmarks' },
    ],
  },
  {
    version: '15.9.0',
    date: '2026-11-14',
    summary: 'Pin important chats.',
    changes: [
      { type: 'new',      text: 'Pin chats to the top of the sidebar' },
    ],
  },
  {
    version: '15.8.0',
    date: '2026-11-14',
    summary: 'Full-text search across your chats.',
    changes: [
      { type: 'new',      text: 'Search the full text of your conversations from the sidebar' },
    ],
  },
  {
    version: '15.7.0',
    date: '2026-11-14',
    summary: 'An offline status banner.',
    changes: [
      { type: 'new',      text: 'A banner shows when you are offline and the app is running from cache' },
    ],
  },
  {
    version: '15.6.0',
    date: '2026-11-14',
    summary: 'Manage plugin secrets from the UI.',
    changes: [
      { type: 'new',      text: 'Manage plugin secrets from Admin → Plugins, with encrypted storage and per-secret expiry' },
    ],
  },
  {
    version: '15.5.0',
    date: '2026-11-14',
    summary: 'A prompt library UI with version history.',
    changes: [
      { type: 'new',      text: 'Browse prompts, insert them and restore earlier versions from the prompt library UI' },
    ],
  },
  {
    version: '15.4.0',
    date: '2026-11-14',
    summary: 'Offline runtime caching for the PWA.',
    changes: [
      { type: 'improved', text: 'Runtime caching keeps pages and assets available when you go offline' },
    ],
  },
  {
    version: '15.3.0',
    date: '2026-11-14',
    summary: 'Retrieval-quality tools: reranking and a chunk inspector.',
    changes: [
      { type: 'new',      text: 'Reranking and a chunk inspector help you tune retrieval quality' },
    ],
  },
  {
    version: '15.2.0',
    date: '2026-11-14',
    summary: 'Version history for saved prompts.',
    changes: [
      { type: 'new',      text: 'Saved prompts keep a version history — restore any earlier revision' },
    ],
  },
  {
    version: '15.1.0',
    date: '2026-11-14',
    summary: 'A simpler, Gemini-inspired blue/black interface.',
    changes: [
      { type: 'improved', text: 'The whole UI is redesigned with a cleaner blue/black theme while keeping every feature' },
    ],
  },
  {
    version: '15.0.0',
    date: '2026-11-11',
    summary: 'First stable 15.x release with polished plugin errors.',
    changes: [
      { type: 'new',      text: 'Plugins now surface clear errors instead of failing silently' },
      { type: 'improved', text: 'First stable 15.x release' },
    ],
  },
  {
    version: '14.0.3',
    date: '2026-08-14',
    summary: 'CLI login link fixed, desktop + mobile builds refreshed.',
    changes: [
      { type: 'fixed',    text: 'Typing "login URL --google" inside the CLI now opens/prints the login link instead of sending the text to the model — and the session hot-swaps onto your HexaLLM account' },
      { type: 'new',      text: 'The CLI prints the Google sign-in link when no browser can be opened (headless/remote setups) and reminds you to log in when you start unauthenticated' },
      { type: 'improved', text: 'Chat starters are personalized — the greeting invites you to continue your last chat, and suggestions mix "continue where you left off" with new ideas grounded in your memories' },
    ],
  },
  {
    version: '14.0.2',
    date: '2026-06-06',
    summary: 'Web search is dramatically faster and shows live progress instead of looking stuck.',
    changes: [
      { type: 'fixed',    text: 'Web search no longer appears to hang — answers come back ~3× faster and a live “Searching the web → Reading sources (m:ss)” timer shows it’s working' },
      { type: 'improved', text: 'Web-grounded answers are routed to a fast model and use fewer, tighter sources, so the first words arrive much sooner' },
    ],
  },
  {
    version: '0.13.2',
    date: '2026-06-05',
    summary: 'Web search actually grounds answers now, and reasoning models get room to think.',
    changes: [
      { type: 'fixed',    text: 'With web search on, models no longer insist they “can’t browse” or cite a 2023 cutoff — they now use the live results (with today’s date) and cite sources' },
      { type: 'improved', text: 'Bigger context window for chat (reasoning models get extra room and a higher output cap) so long chains of thought aren’t cut off mid-reasoning' },
    ],
  },
  {
    version: '0.13.1',
    date: '2026-06-05',
    summary: 'Stability fix for custom configuration.',
    changes: [
      { type: 'fixed', text: 'No longer fails to start when the configuration contains a setting it doesn’t recognise' },
    ],
  },
  {
    version: '0.13.0',
    date: '2026-06-05',
    summary: 'Web search in chat — answers grounded in live sources — plus a livelier “thinking” status.',
    changes: [
      { type: 'new',      text: 'Web search: toggle “Web” in a chat to ground answers in live results, with clickable source citations' },
      { type: 'new',      text: 'A status label next to the assistant cycles playful verbs (Thinking, Pondering, Reasoning, Cooking…) and shows “Searching the web” while it searches' },
      { type: 'improved', text: 'The thinking indicator now appears on every turn, including with reasoning models' },
    ],
  },
  {
    version: '0.12.1',
    date: '2026-06-05',
    summary: 'Chat quality-of-life fixes — scroll, stop, regenerate — plus persona duplication.',
    changes: [
      { type: 'fixed',    text: 'Chat no longer yanks you back to the bottom while you scroll up to read earlier messages during a reply' },
      { type: 'new',      text: '“Jump to latest” button appears when you’ve scrolled up during a streaming reply' },
      { type: 'new',      text: 'Press Esc to stop a generation in progress' },
      { type: 'fixed',    text: 'Regenerating an answer no longer duplicates the turn in your saved chat history' },
      { type: 'new',      text: 'Duplicate any of your own personas to tweak a copy (with its personality and settings)' },
    ],
  },
  {
    version: '0.12.0',
    date: '2026-06-05',
    summary: 'A personality engine for your models, a visual knowledge graph, AI-written tools, and a one-click OpenAI-compatible API — plus daemon-chat fixes.',
    changes: [
      { type: 'new',      text: 'Model Personality Engine: six sliders (creativity, formality, risk, verbosity, empathy, logic vs intuition) that shape the model’s voice and sampling — in chat, personas, and your exposed API' },
      { type: 'new',      text: 'Knowledge Graph: an interactive force-directed view of how the AI stores and connects knowledge — bases, documents, chunks and memories, linked by meaning' },
      { type: 'new',      text: 'AI Tools: the AI writes its own tools (you review, test and approve them); approved tools run sandboxed and are selectable in Agents' },
      { type: 'new',      text: 'Expose as API: turn any model or persona into an OpenAI-compatible endpoint with a dedicated key and per-key usage metering, on a clean /v1 base URL' },
      { type: 'fixed',    text: 'Chatting with a connected HexaLLM daemon no longer hangs on “Agent Thinking…” — the stream stays alive and reasoning models parse their tool calls' },
      { type: 'fixed',    text: 'The thinking indicator now shows on every turn, not just the first' },
      { type: 'improved', text: 'Docker code sandbox fixed (workspaces moved off the service’s private /tmp), which also repaired agent code execution' },
    ],
  },
  {
    version: '0.11.0',
    date: '2026-06-04',
    summary: 'Agents & workflows actually run now — plus a visual flow debugger that shows every step, its token cost, and exactly where a run broke.',
    changes: [
      { type: 'fixed',    text: 'Agents and workflows were producing no output — runs now complete and always return an answer' },
      { type: 'new',      text: 'Agent Flow Debugger: a visual trace of each run (reasoning → tool → result) with per-step token cost, timing, and the failing step highlighted' },
      { type: 'improved', text: 'Reasoning models and chat models that reply in prose now work as agents instead of stalling' },
      { type: 'improved', text: 'Agent runs that hit the step limit now synthesise a best-effort answer instead of finishing empty' },
      { type: 'improved', text: 'The agent/workflow model picker hides models that can’t chat and defaults to a capable one' },
      { type: 'improved', text: 'Agent & workflow token usage now rolls up into your Analytics totals' },
    ],
  },
  {
    version: '0.10.2',
    date: '2026-06-03',
    summary: 'The new app icon now ships on Android too.',
    changes: [
      { type: 'fixed', text: 'Android app icon now shows the new sparkle — the APK was still bundling the old blue mark' },
    ],
  },
  {
    version: '0.10.1',
    date: '2026-06-03',
    summary: 'A fresh app icon that matches the cosy HexaLLM look.',
    changes: [
      { type: 'improved', text: 'New app icon — the warm sparkle from the app, across desktop, mobile, and the browser tab' },
    ],
  },
  {
    version: '0.10.0',
    date: '2026-06-03',
    summary: 'Chat as a guest, a full AI settings panel, on-device voice typing, and smoother streaming.',
    changes: [
      { type: 'new',      text: 'Try the chat without an account — guests get a daily free-token allowance' },
      { type: 'new',      text: 'AI Assistant settings: custom instructions, default model, creativity, max response length, default knowledge base, and a reasoning on/off toggle' },
      { type: 'new',      text: 'Voice input now uses on-device Whisper transcription — reliable, and works in every browser' },
      { type: 'improved', text: 'Smoother, steadier text as replies stream in' },
      { type: 'fixed',    text: 'Sending the first message in a brand-new chat no longer occasionally does nothing' },
    ],
  },
  {
    version: '0.9.1',
    date: '2026-06-02',
    summary: 'Text-to-video in chat, and a fix for collapsed multi-line replies.',
    changes: [
      { type: 'new',   text: 'Generate short videos in any chat — "generate a video of …" or /video' },
      { type: 'fixed', text: 'Streamed replies and the reasoning drawer no longer collapse onto a single line (lost line breaks)' },
    ],
  },
  {
    version: '0.9.0',
    date: '2026-06-02',
    summary: 'Personalise everything — system theme, full-text chat search, and pinned personas.',
    changes: [
      { type: 'new',      text: 'System theme option that follows your OS light/dark setting automatically' },
      { type: 'new',      text: 'Search across the full text of every conversation, with matching snippets' },
      { type: 'new',      text: 'Pin favourite personas to the top and see per-persona usage stats' },
      { type: 'improved', text: 'Appearance settings panel with Light / Dark / System' },
    ],
  },
  {
    version: '0.8.0',
    date: '2026-06-01',
    summary: 'Live streaming, faster replies, and a warm new look across every app.',
    changes: [
      { type: 'new',      text: 'Live token streaming — responses render as they generate' },
      { type: 'new',      text: 'Animated AI sparkle while the assistant is thinking' },
      { type: 'improved', text: 'Direct-prose answers skip the old double-generation pass — much faster first token' },
      { type: 'improved', text: 'Trivial prompts skip the thinking phase entirely' },
      { type: 'improved', text: 'Refreshed warm "sunset" theme with light & dark modes' },
      { type: 'fixed',    text: 'Editable installs no longer run a stale copy — hexallm always uses the installed build' },
      { type: 'fixed',    text: 'Downloads page now always serves the latest CLI wheel' },
    ],
  },
  {
    version: '0.7.0',
    date: '2026-05-26',
    summary: 'Works out of the box — no setup or API key required.',
    changes: [
      { type: 'new',      text: 'Free cloud inference — start chatting with zero setup' },
      { type: 'new',      text: 'Smart routing — your HexaLLM instance or a local runtime when available, otherwise the free cloud' },
      { type: 'new',      text: 'web_search tool — search the web via DuckDuckGo, no API key' },
      { type: 'new',      text: 'fetch_url tool — download and read any URL as plain text' },
      { type: 'new',      text: 'git_run tool — run git commands (status, diff, log, commit…)' },
      { type: 'new',      text: 'ssh_run tool — run commands on remote hosts over SSH' },
      { type: 'improved', text: 'Welcome panel shows where inference is running in a distinct colour' },
      { type: 'improved', text: '/help updated with runtime switching and tool summary' },
      { type: 'improved', text: 'Pin where the CLI runs inference — cloud, local, or auto' },
    ],
  },
  {
    version: '0.6.0',
    date: '2026-05-24',
    summary: 'First public release on PyPI.',
    changes: [
      { type: 'new',      text: 'Published to PyPI — pip install hexallm' },
      { type: 'new',      text: 'Renamed from "Nebula Code" to NebulaCode' },
      { type: 'new',      text: 'ReAct agent loop with multi-turn conversation memory' },
      { type: 'new',      text: 'File tools: read_file, write_file, patch_file, list_files, search_files' },
      { type: 'new',      text: 'run_command — run any shell command locally' },
      { type: 'new',      text: 'hexallm daemon — accept tasks dispatched from the HexaLLM web UI' },
      { type: 'new',      text: 'hexallm login / logout — connect to a HexaLLM instance' },
      { type: 'new',      text: 'Knowledge base search via /use-kb in interactive mode' },
    ],
  },
]

const CHANGE_META: Record<ChangeType, { label: string; color: string; icon: React.ReactNode }> = {
  new:      { label: 'New',      color: 'text-emerald-400 bg-emerald-900/30 border-emerald-800/40', icon: <Plus className="w-3 h-3" /> },
  improved: { label: 'Improved', color: 'text-primary-400 bg-primary-900/30 border-primary-800/40', icon: <Wrench className="w-3 h-3" /> },
  fixed:    { label: 'Fixed',    color: 'text-yellow-400 bg-yellow-900/30 border-yellow-800/40',    icon: <Bug className="w-3 h-3" /> },
}

function ChangelogSection() {
  const [open, setOpen] = useState<string | null>(CHANGELOG[0].version)

  return (
    <div className="card space-y-4">
      <div className="flex items-center gap-2">
        <ScrollText className="w-4 h-4 text-gray-400" />
        <h2 className="text-sm font-semibold text-gray-200">Changelog</h2>
        <span className="text-xs text-gray-600 ml-auto">HexaLLM CLI</span>
      </div>

      <div className="space-y-2">
        {CHANGELOG.map((rel) => {
          const isOpen = open === rel.version
          return (
            <div key={rel.version} className="border border-gray-800 rounded-xl overflow-hidden">
              <button
                onClick={() => setOpen(isOpen ? null : rel.version)}
                className="w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-800/40 transition-colors text-left"
              >
                <ChevronRight className={`w-3.5 h-3.5 text-gray-500 transition-transform flex-shrink-0 ${isOpen ? 'rotate-90' : ''}`} />
                <span className="font-mono text-sm font-semibold text-gray-100">v{rel.version}</span>
                <span className="text-xs text-gray-500">{rel.date}</span>
                {rel.version === CHANGELOG[0].version && (
                  <span className="ml-1 text-xs px-1.5 py-0.5 rounded-full bg-primary-900/40 text-primary-400 border border-primary-800/40">latest</span>
                )}
                <span className="ml-auto text-xs text-gray-500 hidden sm:block truncate max-w-xs">{rel.summary}</span>
              </button>

              {isOpen && (
                <div className="px-4 pb-4 pt-1 space-y-2 border-t border-gray-800">
                  <p className="text-xs text-gray-400 mb-3">{rel.summary}</p>
                  <div className="space-y-1.5">
                    {rel.changes.map((c, i) => {
                      const meta = CHANGE_META[c.type]
                      return (
                        <div key={i} className="flex items-start gap-2.5">
                          <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-xs font-medium flex-shrink-0 mt-0.5 ${meta.color}`}>
                            {meta.icon}{meta.label}
                          </span>
                          <span className="text-xs text-gray-300">{c.text}</span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function DownloadsPage() {
  const [localItems, setLocalItems] = useState<LocalItem[]>([])
  const [release, setRelease] = useState<GHRelease | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const localFetch = fetch(`${baseURL}/downloads`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    }).then(r => r.json()).catch(() => [])

    const ghFetch = fetch(GITHUB_API_URL, {
      headers: { Accept: 'application/vnd.github+json' },
    }).then(r => r.json()).catch(() => null)

    Promise.all([localFetch, ghFetch]).then(([local, gh]) => {
      setLocalItems(Array.isArray(local) ? local : [])
      setRelease(gh?.tag_name ? gh : null)
      setLoading(false)
    })
  }, [])

  const version = release?.tag_name?.replace(/^v/, '') ?? '15.22.0'
  const ghAssets: GHAsset[] = release?.assets ?? []
  const cliItems = localItems.filter(i => i.type === 'python-wheel')

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-100 flex items-center gap-2">
            <Download className="w-6 h-6 text-primary-400" />Downloads
          </h1>
          <p className="text-sm text-gray-400 mt-1">
            Install HexaLLM apps and tools on your devices.
          </p>
        </div>
        {release && (
          <a href={`${GITHUB_RELEASE_URL}/tag/${release.tag_name}`}
            target="_blank" rel="noopener noreferrer"
            className="badge bg-gray-800 text-gray-400 border border-gray-700 hover:text-gray-200 transition-colors flex items-center gap-1.5 text-xs py-1.5 px-2.5 flex-shrink-0">
            <Tag className="w-3 h-3" />v{version}
          </a>
        )}
      </div>

      {/* CLI */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-2">
          <Terminal className="w-3.5 h-3.5" />Terminal
        </h2>
        {loading ? (
          <div className="card flex items-center gap-3 text-gray-500">
            <Cpu className="w-4 h-4 animate-spin" />Loading…
          </div>
        ) : cliItems.length === 0 ? (
          <div className="card space-y-3">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-emerald-900/30 border border-emerald-700/40 flex items-center justify-center flex-shrink-0">
                <Terminal className="w-6 h-6 text-emerald-400" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base font-semibold text-gray-100">HexaLLM CLI</h2>
                  <span className="badge bg-emerald-900/30 text-emerald-400 border border-emerald-800/40">v{version}</span>
                  <span className="badge bg-gray-800 text-gray-400">Python wheel</span>
                </div>
                <p className="text-sm text-gray-400 mt-1">
                  Terminal AI coding assistant — works instantly, no Ollama required.
                </p>
              </div>
              <a
                href={`https://pypi.org/project/hexallm/${version === '15.22.0' ? '#files' : ''}`}
                target="_blank" rel="noopener noreferrer"
                className="btn-primary gap-2 flex-shrink-0 text-sm"
              >
                <Download className="w-4 h-4" />
                PyPI
              </a>
            </div>
            <div className="space-y-2">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Installation</p>
              <CodeLine code={`pip install hexallm==${version}`} label="Latest release on PyPI" />
              <CodeLine code="hexallm" label="Start the interactive coding session" />
            </div>
          </div>
        ) : (
          cliItems.map(item => <CliCard key={item.filename} item={item} />)
        )}
      </section>

      {/* Desktop */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-2">
          <Monitor className="w-3.5 h-3.5" />Desktop
        </h2>
        {loading ? (
          <div className="card flex items-center gap-3 text-gray-500">
            <Cpu className="w-4 h-4 animate-spin" />Loading…
          </div>
        ) : (
          <DesktopCard assets={ghAssets} version={version} />
        )}
      </section>

      {/* Mobile */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-2">
          <Smartphone className="w-3.5 h-3.5" />Mobile
        </h2>
        {loading ? (
          <div className="card flex items-center gap-3 text-gray-500">
            <Cpu className="w-4 h-4 animate-spin" />Loading…
          </div>
        ) : (
          <MobileCard assets={ghAssets} version={version} />
        )}
      </section>

      {/* Changelog */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-2">
          <ScrollText className="w-3.5 h-3.5" />Changelog
        </h2>
        <ChangelogSection />
      </section>
    </div>
  )
}
