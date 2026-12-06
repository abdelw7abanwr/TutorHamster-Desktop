/**
 * Preload script for TutorHamster Main Window
 * Displays an authentic Apple Loading Indicator HUD in the center of the screen
 * during page navigation and heavy network operations.
 */
const { ipcRenderer, contextBridge, webFrame } = require('electron')

// Safely bridge localized strings, sound asset, flags, saved academy, and cursor CSS
let localeData = {}
let waterDropDataUri = ''
let customCursorCss = ''
let languageFlags = {}
let savedAcademyData = null
try {
  localeData = ipcRenderer.sendSync('get-splash-locale') || {}
  contextBridge.exposeInMainWorld('offlineLocale', localeData)
} catch (e) {}
try {
  waterDropDataUri = ipcRenderer.sendSync('get-water-drop-sound') || ''
} catch (e) {}
try {
  customCursorCss = ipcRenderer.sendSync('get-custom-cursor-css') || ''
} catch (e) {}
try {
  languageFlags = ipcRenderer.sendSync('get-language-flags') || {}
} catch (e) {}
try {
  savedAcademyData = ipcRenderer.sendSync('get-saved-academy') || null
} catch (e) {}

contextBridge.exposeInMainWorld('offlineAPI', {
  notifyInternetRestored: () => ipcRenderer.send('internet-restored'),
  retryConnection: () => ipcRenderer.send('retry-connection')
})

contextBridge.exposeInMainWorld('maintenanceAPI', {
  checkServerHealth: () => ipcRenderer.invoke('check-server-health'),
  onLocaleChanged: (callback) => {
    ipcRenderer.on('locale-changed', (event, newLocale) => callback(newLocale))
  }
})

contextBridge.exposeInMainWorld('identifyAPI', {
  identifyPhone: (phone) => ipcRenderer.invoke('identify-phone', phone),
  selectAcademy: (match) => ipcRenderer.invoke('select-academy', match),
  getSavedAcademy: () => savedAcademyData,
  cancelSwitchAcademy: () => ipcRenderer.send('cancel-switch-academy'),
  setLocale: (code) => ipcRenderer.send('set-app-locale', code),
  getLanguageFlags: () => languageFlags,
  onLocaleChanged: (callback) => {
    ipcRenderer.on('locale-changed', (event, newLocale) => callback(newLocale))
  }
})

// Expose desktop environment flag so website detects it 100%
try {
  contextBridge.exposeInMainWorld('isElectron', true)
} catch (e) {}

const isOfflinePage = window.location.href.includes('offline.html')
const isMaintenancePage = window.location.href.includes('maintenance.html')
const isIdentifyPage = window.location.href.includes('identify.html')
const isSystemStatusPage = isOfflinePage || isMaintenancePage || isIdentifyPage

let hudHost = null
let shadowRoot = null
let activeRequests = 0
let loadingTimer = null

function createAppleHUD() {
  if (hudHost) return hudHost
  if (isSystemStatusPage) return null

  hudHost = document.createElement('tutor-apple-hud')
  shadowRoot = hudHost.attachShadow({ mode: 'closed' })

  const style = document.createElement('style')
  style.textContent = `
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      opacity: 0;
      visibility: hidden;
      transition: opacity 0.22s cubic-bezier(0.16, 1, 0.3, 1), visibility 0.22s;
    }
    :host(.active) {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
    }
    .hud-backdrop {
      position: absolute;
      inset: 0;
      background: rgba(0, 0, 0, 0.08);
      backdrop-filter: blur(2px);
      -webkit-backdrop-filter: blur(2px);
    }
    .hud-card {
      position: relative;
      width: 82px;
      height: 82px;
      border-radius: 22px;
      background: linear-gradient(145deg, rgba(255, 255, 255, 0.86), rgba(246, 248, 253, 0.74));
      backdrop-filter: blur(28px) saturate(210%);
      -webkit-backdrop-filter: blur(28px) saturate(210%);
      border: 1px solid rgba(255, 255, 255, 0.84);
      box-shadow:
        0 20px 45px -10px rgba(15, 23, 42, 0.20),
        0 4px 14px -4px rgba(15, 23, 42, 0.08),
        inset 0 1.5px 0 rgba(255, 255, 255, 0.94);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #1d1d1f;
      transform: scale(0.92);
      transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
    }
    :host(.active) .hud-card {
      transform: scale(1);
    }
    @media (prefers-color-scheme: dark) {
      .hud-card {
        background: linear-gradient(145deg, rgba(34, 35, 44, 0.86), rgba(22, 23, 30, 0.78));
        border: 1px solid rgba(255, 255, 255, 0.18);
        box-shadow: 0 22px 50px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.2);
        color: #f5f5f7;
      }
    }
    /* Authentic Crisp 12-Blade Apple UIActivityIndicatorView SVG Spinner */
    svg.apple-spinner {
      width: 34px;
      height: 34px;
      display: block;
    }
    svg.apple-spinner rect {
      fill: currentColor;
      opacity: 0.14;
      animation-name: appleBladeFade;
      animation-duration: 0.96s;
      animation-timing-function: linear;
      animation-iteration-count: infinite;
    }
    svg.apple-spinner rect:nth-child(1)  { animation-delay: -0.96s; }
    svg.apple-spinner rect:nth-child(2)  { animation-delay: -0.88s; }
    svg.apple-spinner rect:nth-child(3)  { animation-delay: -0.80s; }
    svg.apple-spinner rect:nth-child(4)  { animation-delay: -0.72s; }
    svg.apple-spinner rect:nth-child(5)  { animation-delay: -0.64s; }
    svg.apple-spinner rect:nth-child(6)  { animation-delay: -0.56s; }
    svg.apple-spinner rect:nth-child(7)  { animation-delay: -0.48s; }
    svg.apple-spinner rect:nth-child(8)  { animation-delay: -0.40s; }
    svg.apple-spinner rect:nth-child(9)  { animation-delay: -0.32s; }
    svg.apple-spinner rect:nth-child(10) { animation-delay: -0.24s; }
    svg.apple-spinner rect:nth-child(11) { animation-delay: -0.16s; }
    svg.apple-spinner rect:nth-child(12) { animation-delay: -0.08s; }

    @keyframes appleBladeFade {
      0% { opacity: 1; }
      100% { opacity: 0.14; }
    }
  `

  const backdrop = document.createElement('div')
  backdrop.className = 'hud-backdrop'

  const card = document.createElement('div')
  card.className = 'hud-card'

  const svgNS = 'http://www.w3.org/2000/svg'
  const spinner = document.createElementNS(svgNS, 'svg')
  spinner.setAttribute('class', 'apple-spinner')
  spinner.setAttribute('viewBox', '0 0 36 36')
  spinner.setAttribute('aria-hidden', 'true')
  for (let i = 0; i < 12; i++) {
    const rect = document.createElementNS(svgNS, 'rect')
    rect.setAttribute('x', '16.45')
    rect.setAttribute('y', '2.2')
    rect.setAttribute('width', '3.1')
    rect.setAttribute('height', '9.2')
    rect.setAttribute('rx', '1.55')
    rect.setAttribute('transform', `rotate(${i * 30} 18 18)`)
    spinner.appendChild(rect)
  }

  card.appendChild(spinner)
  shadowRoot.appendChild(style)
  shadowRoot.appendChild(backdrop)
  shadowRoot.appendChild(card)

  return hudHost
}

function showLoader() {
  if (isSystemStatusPage) return
  const hud = createAppleHUD()
  if (!hud) return
  if (!document.body && document.documentElement) {
    document.documentElement.appendChild(hud)
  } else if (document.body && !hud.parentElement) {
    document.body.appendChild(hud)
  }
  hud.classList.add('active')
}

function hideLoader() {
  if (hudHost) {
    hudHost.classList.remove('active')
  }
}

// 1. Initial page load display
showLoader()

// 2. Hide on DOM ready / complete
window.addEventListener('DOMContentLoaded', () => {
  const hud = createAppleHUD()
  if (hud && document.body && !hud.parentElement) {
    document.body.appendChild(hud)
  }
  // Short delay for smoothness
  setTimeout(hideLoader, 200)
})

window.addEventListener('load', () => {
  setTimeout(hideLoader, 150)
})

// 3. Show immediately on navigation (link clicks or page unload)
window.addEventListener('beforeunload', () => {
  showLoader()
})

// 4. Handle Electron Main Process IPC events
ipcRenderer.on('toggle-apple-loading', (event, isLoading) => {
  if (isLoading) {
    showLoader()
  } else {
    setTimeout(hideLoader, 150)
  }
})

// 5. Monitor AJAX / Fetch requests with delay threshold to capture heaviness (التقل)
const originalFetch = window.fetch
if (typeof originalFetch === 'function') {
  window.fetch = async function (...args) {
    activeRequests++
    if (!loadingTimer) {
      // Show loader if the request takes more than 350ms (perceptible heaviness)
      loadingTimer = setTimeout(() => {
        if (activeRequests > 0) showLoader()
      }, 350)
    }

    try {
      return await originalFetch.apply(this, args)
    } finally {
      activeRequests--
      if (activeRequests <= 0) {
        activeRequests = 0
        if (loadingTimer) {
          clearTimeout(loadingTimer)
          loadingTimer = null
        }
        setTimeout(hideLoader, 150)
      }
    }
  }
}

// ==========================================
// Apple-style In-App Auto-Update Notification
// ==========================================
let updateModalHost = null
let updateModalShadow = null
let currentUpdateInfo = null

function createUpdateModal() {
  if (updateModalHost) return updateModalHost

  const locale = {
    dir: 'rtl',
    updateAvailableTitle: 'تحديث جديد متوفر! 🚀',
    updateAvailableDesc: 'يتوفر إصدار جديد ({version}) يحتوي على تحسينات ومزايا جديدة. هل ترغب في تنزيله الآن؟',
    updateDownloadBtn: 'تنزيل التحديث',
    updateLaterBtn: 'لاحقاً',
    updateDownloading: 'جاري تنزيل التحديث...',
    updateReadyTitle: 'التحديث جاهز للتثبيت! 🎉',
    updateReadyDesc: 'تم تنزيل التحديث بنجاح. هل تريد إعادة تشغيل التطبيق وتثبيته الآن؟',
    updateRestartBtn: 'إعادة التشغيل والتثبيت',
    ...localeData
  }

  updateModalHost = document.createElement('tutor-apple-update-modal')
  updateModalHost.style.position = 'fixed'
  updateModalHost.style.inset = '0'
  updateModalHost.style.zIndex = '2147483647'
  updateModalHost.style.display = 'none'
  updateModalShadow = updateModalHost.attachShadow({ mode: 'closed' })

  const style = document.createElement('style')
  style.textContent = `
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      display: flex;
      align-items: center;
      justify-content: center;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.25s cubic-bezier(0.16, 1, 0.3, 1);
      font-family: 'Baloo Bhaijaan 2', -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif;
    }
    :host(.active) {
      opacity: 1;
      pointer-events: auto;
    }
    .modal-backdrop {
      position: absolute;
      inset: 0;
      background: rgba(15, 23, 42, 0.35);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
    }
    .modal-card {
      position: relative;
      width: 440px;
      max-width: 90vw;
      background: #ffffff;
      border-radius: 22px;
      border: 1px solid rgba(0, 0, 0, 0.08);
      box-shadow: 0 25px 60px -10px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(0, 0, 0, 0.04);
      padding: 26px 28px 22px;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 12px;
      transform: scale(0.94);
      transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
    }
    :host(.active) .modal-card {
      transform: scale(1);
    }
    .icon-badge {
      width: 54px;
      height: 54px;
      border-radius: 14px;
      display: flex;
      align-items: center;
      justify-content: center;
      filter: drop-shadow(0 6px 12px rgba(74, 29, 150, 0.25));
    }
    .icon-badge svg {
      width: 54px;
      height: 54px;
    }
    .modal-title {
      font-size: 19px;
      font-weight: 800;
      color: #1d1d1f;
      line-height: 1.25;
      margin: 0;
    }
    .modal-desc {
      font-size: 14px;
      color: #6e6e73;
      line-height: 1.5;
      margin: 0;
    }
    .progress-box {
      width: 100%;
      display: none;
      flex-direction: column;
      gap: 6px;
      margin-top: 4px;
    }
    .progress-track {
      width: 100%;
      height: 6px;
      background: rgba(0, 0, 0, 0.08);
      border-radius: 999px;
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, #0071e3, #4f46e5);
      border-radius: 999px;
      transition: width 0.1s linear;
    }
    .progress-label {
      font-size: 12px;
      font-weight: 600;
      color: #86868b;
    }
    .modal-actions {
      display: flex;
      width: 100%;
      gap: 10px;
      margin-top: 6px;
    }
    .btn {
      flex: 1;
      padding: 10px 16px;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      font-family: inherit;
      border: none;
      outline: none;
      transition: all 0.2s ease;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .btn-primary {
      background: #0071e3;
      color: #ffffff;
      box-shadow: 0 4px 12px rgba(0, 113, 227, 0.3);
    }
    .btn-primary:hover {
      background: #0077ed;
      box-shadow: 0 6px 16px rgba(0, 113, 227, 0.4);
    }
    .btn-secondary {
      background: #f5f5f7;
      color: #6e6e73;
      border: 1px solid rgba(0, 0, 0, 0.06);
    }
    .btn-secondary:hover {
      background: #e5e5ea;
      color: #1d1d1f;
    }
  `

  const backdrop = document.createElement('div')
  backdrop.className = 'modal-backdrop'

  const card = document.createElement('div')
  card.className = 'modal-card'
  card.setAttribute('dir', locale.dir || 'ltr')

  card.innerHTML = `
    <div class="icon-badge">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><defs><linearGradient id="up_bg" x1="0.1" y1="1" x2="0.9" y2="0"><stop offset="0" stop-color="#1B0838"/><stop offset="0.55" stop-color="#4A1D96"/><stop offset="1" stop-color="#8B4FD6"/></linearGradient><radialGradient id="up_gl" cx="0.3" cy="0.12" r="0.75"><stop offset="0" stop-color="#fff" stop-opacity="0.22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient><linearGradient id="up_st" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F6E8CC"/><stop offset="0.55" stop-color="#D1B88C"/><stop offset="1" stop-color="#8F7550"/></linearGradient><linearGradient id="up_sv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.5"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.05"/><stop offset="1" stop-color="#1B0838" stop-opacity="0.35"/></linearGradient><radialGradient id="up_dt" cx="0.35" cy="0.28" r="0.85"><stop offset="0" stop-color="#FFF6B8"/><stop offset="0.4" stop-color="#FFDB2E"/><stop offset="1" stop-color="#F08A00"/></radialGradient><radialGradient id="up_hl" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#FFD60A" stop-opacity="0.42"/><stop offset="1" stop-color="#FFD60A" stop-opacity="0"/></radialGradient></defs><rect width="240" height="240" rx="54" fill="url(#up_bg)"/><rect width="240" height="240" rx="54" fill="url(#up_gl)"/><g transform="translate(0,6)"><circle cx="120" cy="72" r="64" fill="url(#up_hl)"/><rect x="95" y="124" width="50" height="90" rx="25" fill="#0B0220" fill-opacity="0.18"/><rect x="97" y="119" width="46" height="90" rx="23" fill="#0B0220" fill-opacity="0.22"/><rect x="99" y="107" width="42" height="90" rx="21" fill="url(#up_st)"/><rect x="99" y="107" width="42" height="90" rx="21" fill="url(#up_sv)"/><rect x="99" y="107" width="42" height="90" rx="21" fill="none" stroke="#fff" stroke-opacity="0.65" stroke-width="1.6"/><rect x="105" y="115" width="5" height="62" rx="2.5" fill="#fff" fill-opacity="0.6"/><path d="M120 30C133 48 146 58 146 72A26 26 0 0 1 94 72C94 58 107 48 120 30Z" fill="url(#up_dt)"/><ellipse cx="110" cy="66" rx="5" ry="9" fill="#fff" fill-opacity="0.75" transform="rotate(18 110 66)"/></g></svg>
    </div>
    <h2 class="modal-title" id="update-title">${locale.updateAvailableTitle || 'New Update Available!'}</h2>
    <p class="modal-desc" id="update-desc">${locale.updateAvailableDesc || 'A new update is available.'}</p>
    <div class="progress-box" id="update-progress-box">
      <div class="progress-track">
        <div class="progress-fill" id="update-progress-fill"></div>
      </div>
      <span class="progress-label" id="update-progress-label">${locale.updateDownloading || 'Downloading...'}</span>
    </div>
    <div class="modal-actions" id="update-actions">
      <button class="btn btn-primary" id="btn-update-download">${locale.updateDownloadBtn || 'Download Update'}</button>
      <button class="btn btn-secondary" id="btn-update-later">${locale.updateLaterBtn || 'Later'}</button>
    </div>
  `

  updateModalShadow.appendChild(style)
  if (customCursorCss) {
    const cursorStyle = document.createElement('style')
    cursorStyle.id = 'tutor-cursor-style'
    cursorStyle.textContent = customCursorCss.replace(/html,\s*body/g, ':host, .modal-card, .modal-backdrop')
    updateModalShadow.appendChild(cursorStyle)
  }
  updateModalShadow.appendChild(backdrop)
  updateModalShadow.appendChild(card)

  const btnDownload = updateModalShadow.getElementById('btn-update-download')
  const btnLater = updateModalShadow.getElementById('btn-update-later')
  const progressBox = updateModalShadow.getElementById('update-progress-box')

  btnDownload.addEventListener('click', () => {
    if (btnDownload.dataset.state === 'ready') {
      ipcRenderer.send('quit-and-install-update')
    } else {
      btnDownload.style.display = 'none'
      btnLater.style.display = 'none'
      progressBox.style.display = 'flex'
      ipcRenderer.send('start-download-update', currentUpdateInfo || {})
    }
  })

  btnLater.addEventListener('click', () => {
    updateModalHost.classList.remove('active')
    updateModalHost.style.display = 'none'
    updateModalDismissed = true
  })

  return updateModalHost
}

let updateModalDismissed = false

function showUpdateModal (info) {
  if (window.location.href.includes('offline.html')) return
  if (!info || updateModalDismissed) return
  currentUpdateInfo = info

  const host = createUpdateModal()
  const mount = () => {
    const root = document.documentElement || document.body
    if (root && !host.parentElement) {
      root.appendChild(host)
    }

    const locale = { ...localeData }
    const descEl = updateModalShadow && updateModalShadow.getElementById('update-desc')
    if (descEl && (locale.updateAvailableDesc || info.version)) {
      const template = locale.updateAvailableDesc || 'يتوفر إصدار جديد ({version}) يحتوي على تحسينات ومزايا جديدة. هل ترغب في تنزيله الآن؟'
      descEl.innerText = template.replace('{version}', info.version || '')
    }

    host.style.display = 'flex'
    // Microtask to allow CSS transition
    setTimeout(() => {
      host.classList.add('active')
    }, 20)
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true })
  } else {
    mount()
  }
}

ipcRenderer.on('update-available', (event, info) => {
  showUpdateModal(info)
})

// Ensure modal re-mounts if single page application navigates or dynamically replaces root
window.addEventListener('load', () => {
  if (currentUpdateInfo && !updateModalDismissed) {
    showUpdateModal(currentUpdateInfo)
  }
})

ipcRenderer.on('update-download-progress', (event, { percent }) => {
  if (!updateModalShadow) return
  const fill = updateModalShadow.getElementById('update-progress-fill')
  const label = updateModalShadow.getElementById('update-progress-label')
  const locale = { ...localeData }
  if (fill) fill.style.width = percent + '%'
  if (label) label.innerText = `${locale.updateDownloading || 'جاري التنزيل...'} ${percent}%`
})

ipcRenderer.on('update-downloaded', (event, { version }) => {
  if (!updateModalShadow) return
  const locale = { ...localeData }
  const titleEl = updateModalShadow.getElementById('update-title')
  const descEl = updateModalShadow.getElementById('update-desc')
  const progressBox = updateModalShadow.getElementById('update-progress-box')
  const btnDownload = updateModalShadow.getElementById('btn-update-download')
  const btnLater = updateModalShadow.getElementById('btn-update-later')

  if (titleEl) titleEl.innerText = locale.updateReadyTitle || 'التحديث جاهز للتثبيت! 🎉'
  if (descEl) descEl.innerText = locale.updateReadyDesc || 'تم تنزيل التحديث بنجاح. هل تريد إعادة تشغيل التطبيق وتثبيته الآن؟'
  if (progressBox) progressBox.style.display = 'none'

  if (btnDownload) {
    btnDownload.innerText = locale.updateRestartBtn || 'إعادة التشغيل والتثبيت'
    btnDownload.dataset.state = 'ready'
    btnDownload.style.display = 'flex'
  }
  if (btnLater) btnLater.style.display = 'flex'
})

// ==========================================
// Frosted-Glass iPhone Dynamic Island Notifications
// + Soft Water Drop Audio File (assets/sounds/water-drop.wav)
// ==========================================
let waterDropAudioCtx = null

function playWaterDropSound () {
  // 1. Primary: play real assets/sounds/water-drop.wav file via HTML5 Audio
  if (waterDropDataUri) {
    try {
      const audio = new Audio(waterDropDataUri)
      audio.volume = 0.72
      const playPromise = audio.play()
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => playWaterDropSynthFallback())
      }
      return
    } catch (e) {}
  }

  // 2. Fallback: Web Audio API synthesizer
  playWaterDropSynthFallback()
}

function playWaterDropSynthFallback () {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return

    if (!waterDropAudioCtx || waterDropAudioCtx.state === 'closed') {
      waterDropAudioCtx = new AudioCtx()
    }

    const scheduleDrop = (ctx) => {
      const now = ctx.currentTime + 0.01
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(2400, now)
      filter.Q.setValueAtTime(0.8, now)
      filter.connect(ctx.destination)

      const primaryOsc = ctx.createOscillator()
      const primaryGain = ctx.createGain()
      primaryOsc.type = 'sine'
      primaryOsc.frequency.setValueAtTime(520, now)
      primaryOsc.frequency.exponentialRampToValueAtTime(1140, now + 0.088)

      primaryGain.gain.setValueAtTime(0.0001, now)
      primaryGain.gain.linearRampToValueAtTime(0.16, now + 0.01)
      primaryGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16)

      primaryOsc.connect(primaryGain)
      primaryGain.connect(filter)
      primaryOsc.start(now)
      primaryOsc.stop(now + 0.17)
    }

    if (waterDropAudioCtx.state === 'suspended') {
      waterDropAudioCtx.resume().then(() => scheduleDrop(waterDropAudioCtx)).catch(() => {})
    } else {
      scheduleDrop(waterDropAudioCtx)
    }
  } catch (e) {}
}

let islandHost = null
let islandShadow = null
let islandPopover = null
let islandLiveRegion = null
let activeIslandItem = null
let islandDismissTimer = null
let islandRemainingMs = 0
let islandTimerStartedAt = 0
let isIslandPaused = false
let islandNextId = 1
const islandQueue = []

const TUTOR_LOGO_SVG = `
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" aria-hidden="true">
    <defs>
      <linearGradient id="di_bg" x1="0.1" y1="1" x2="0.9" y2="0"><stop offset="0" stop-color="#1B0838"/><stop offset="0.55" stop-color="#4A1D96"/><stop offset="1" stop-color="#8B4FD6"/></linearGradient>
      <radialGradient id="di_gl" cx="0.3" cy="0.12" r="0.75"><stop offset="0" stop-color="#fff" stop-opacity="0.22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      <linearGradient id="di_st" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F6E8CC"/><stop offset="0.55" stop-color="#D1B88C"/><stop offset="1" stop-color="#8F7550"/></linearGradient>
      <linearGradient id="di_sv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.5"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.05"/><stop offset="1" stop-color="#1B0838" stop-opacity="0.35"/></linearGradient>
      <radialGradient id="di_dt" cx="0.35" cy="0.28" r="0.85"><stop offset="0" stop-color="#FFF6B8"/><stop offset="0.4" stop-color="#FFDB2E"/><stop offset="1" stop-color="#F08A00"/></radialGradient>
      <radialGradient id="di_hl" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#FFD60A" stop-opacity="0.42"/><stop offset="1" stop-color="#FFD60A" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="240" height="240" rx="54" fill="url(#di_bg)"/>
    <rect width="240" height="240" rx="54" fill="url(#di_gl)"/>
    <g transform="translate(0,6)">
      <circle cx="120" cy="72" r="64" fill="url(#di_hl)"/>
      <rect x="95" y="124" width="50" height="90" rx="25" fill="#0B0220" fill-opacity="0.18"/>
      <rect x="97" y="119" width="46" height="90" rx="23" fill="#0B0220" fill-opacity="0.22"/>
      <rect x="99" y="107" width="42" height="90" rx="21" fill="url(#di_st)"/>
      <rect x="99" y="107" width="42" height="90" rx="21" fill="url(#di_sv)"/>
      <rect x="99" y="107" width="42" height="90" rx="21" fill="none" stroke="#fff" stroke-opacity="0.65" stroke-width="1.6"/>
      <rect x="105" y="115" width="5" height="62" rx="2.5" fill="#fff" fill-opacity="0.6"/>
      <path d="M120 30C133 48 146 58 146 72A26 26 0 0 1 94 72C94 58 107 48 120 30Z" fill="url(#di_dt)"/>
      <ellipse cx="110" cy="66" rx="5" ry="9" fill="#fff" fill-opacity="0.75" transform="rotate(18 110 66)"/>
    </g>
  </svg>
`

const ONLINE_BADGE_SVG = `
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8.288 15.038a5.25 5.25 0 0 1 7.424 0"/>
    <path d="M5.106 11.856c3.807-3.808 9.98-3.808 13.788 0"/>
    <path d="M1.924 8.674c5.565-5.565 14.587-5.565 20.152 0"/>
    <path d="M12.53 18.22l-.53.53-.53-.53a.75.75 0 0 1 1.06 0Z"/>
  </svg>
`

const BELL_BADGE_SVG = `
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0"/>
  </svg>
`

function createDynamicIsland () {
  if (islandHost && islandShadow && islandPopover) return islandHost

  const locale = {
    dir: 'rtl',
    notificationsRegion: 'الإشعارات',
    closeNotification: 'إغلاق الإشعار',
    ...localeData
  }

  islandHost = document.createElement('tutor-dynamic-island')
  islandShadow = islandHost.attachShadow({ mode: 'closed' })

  const style = document.createElement('style')
  style.textContent = `
    :host {
      all: initial;
      display: block;
      position: fixed;
      top: 0;
      left: 0;
      width: 0;
      height: 0;
      overflow: visible;
      z-index: 2147483647;
      pointer-events: none;
      font-family: 'Baloo Bhaijaan 2', -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", sans-serif;
    }

    .sr-only {
      position: fixed;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }

    .island-popover {
      position: fixed;
      inset: 14px 0 auto 0;
      margin: 0 auto;
      width: fit-content;
      height: fit-content;
      max-width: min(440px, calc(100vw - 24px));
      padding: 0;
      border: 0;
      background: transparent;
      overflow: visible;
      pointer-events: none;
      opacity: 0;
      transition-property: opacity, transform, display, overlay;
      transition-duration: 0.42s;
      transition-timing-function: cubic-bezier(0.22, 1.18, 0.36, 1);
      transition-behavior: allow-discrete;
    }

    .island-popover.fallback-open {
      display: block;
      z-index: 2147483647;
    }

    @media (prefers-reduced-motion: no-preference) {
      .island-popover {
        transform: translateY(-22px) scale(0.72, 0.68);
      }
    }

    .island-popover:popover-open,
    .island-popover.fallback-open {
      opacity: 1;
      @starting-style {
        opacity: 0;
      }
      @media (prefers-reduced-motion: no-preference) {
        transform: translateY(0) scale(1, 1);
        @starting-style {
          transform: translateY(-22px) scale(0.72, 0.68);
        }
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .island-popover {
        transition-duration: 0.14s;
      }
    }

    .island-pill {
      position: relative;
      pointer-events: auto;
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: min(290px, calc(100vw - 24px));
      max-width: min(440px, calc(100vw - 24px));
      min-height: 56px;
      padding: 10px 14px 13px;
      border-radius: 30px;
      color: #1d1d1f;
      background: linear-gradient(
        145deg,
        rgba(255, 255, 255, 0.78) 0%,
        rgba(248, 250, 255, 0.64) 55%,
        rgba(241, 245, 253, 0.56) 100%
      );
      backdrop-filter: blur(28px) saturate(210%) brightness(1.04);
      -webkit-backdrop-filter: blur(28px) saturate(210%) brightness(1.04);
      border: 1px solid rgba(255, 255, 255, 0.82);
      box-shadow:
        0 20px 44px -12px rgba(15, 23, 42, 0.22),
        0 6px 18px -4px rgba(15, 23, 42, 0.08),
        inset 0 1.5px 0 rgba(255, 255, 255, 0.94),
        inset 0 -1px 0 rgba(255, 255, 255, 0.30);
      overflow: hidden;
      cursor: default;
      user-select: none;
      -webkit-font-smoothing: antialiased;
      transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.24s ease;
    }

    .island-pill.is-clickable {
      cursor: pointer;
    }

    .island-pill::before {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: inherit;
      background: radial-gradient(
        120% 70% at 50% 0%,
        rgba(255, 255, 255, 0.62) 0%,
        rgba(255, 255, 255, 0.14) 45%,
        rgba(255, 255, 255, 0) 75%
      );
      pointer-events: none;
    }

    .island-pill:hover {
      box-shadow:
        0 24px 52px -12px rgba(15, 23, 42, 0.26),
        0 8px 22px -4px rgba(15, 23, 42, 0.10),
        inset 0 1.5px 0 rgba(255, 255, 255, 0.96),
        inset 0 -1px 0 rgba(255, 255, 255, 0.36);
    }

    @media (prefers-reduced-motion: no-preference) {
      .island-pill:hover {
        transform: scale(1.015);
      }
      .island-pill.is-clickable:active {
        transform: scale(0.985);
      }
    }

    .island-badge {
      position: relative;
      flex-shrink: 0;
      width: 38px;
      height: 38px;
      border-radius: 13px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(255, 255, 255, 0.65);
      box-shadow:
        0 6px 14px -4px rgba(74, 29, 150, 0.28),
        inset 0 1px 0 rgba(255, 255, 255, 0.85);
      overflow: hidden;
    }

    .island-badge.type-online {
      background: linear-gradient(135deg, rgba(34, 197, 94, 0.20), rgba(16, 185, 129, 0.12));
      color: #16a34a;
      border: 1px solid rgba(34, 197, 94, 0.30);
      box-shadow: 0 6px 14px -4px rgba(22, 163, 74, 0.22);
    }

    .island-badge.type-notification {
      background: linear-gradient(135deg, rgba(0, 113, 227, 0.18), rgba(99, 102, 241, 0.14));
      color: #0071e3;
      border: 1px solid rgba(0, 113, 227, 0.24);
      box-shadow: 0 6px 14px -4px rgba(0, 113, 227, 0.22);
    }

    .island-badge.type-security {
      background: linear-gradient(135deg, rgba(239, 68, 68, 0.24), rgba(220, 38, 38, 0.16));
      border: 1px solid rgba(239, 68, 68, 0.42);
      box-shadow: 0 6px 16px -4px rgba(239, 68, 68, 0.36);
    }

    .island-emoji-badge {
      font-size: 22px;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    @media (prefers-reduced-motion: no-preference) {
      .island-emoji-badge {
        animation: angryShake 0.55s ease-in-out;
      }
    }

    @keyframes angryShake {
      0%, 100% { transform: rotate(0deg) scale(1); }
      20% { transform: rotate(-10deg) scale(1.12); }
      40% { transform: rotate(10deg) scale(1.12); }
      60% { transform: rotate(-7deg) scale(1.06); }
      80% { transform: rotate(6deg) scale(1.03); }
    }

    .island-badge svg {
      width: 100%;
      height: 100%;
      display: block;
    }

    .island-badge.type-online svg,
    .island-badge.type-notification svg {
      width: 20px;
      height: 20px;
    }

    .island-badge img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      border-radius: inherit;
      display: block;
    }

    .island-ripple {
      position: absolute;
      inset: 0;
      border-radius: inherit;
      border: 2px solid rgba(139, 79, 214, 0.45);
      opacity: 0;
      pointer-events: none;
    }

    .island-badge.type-online .island-ripple {
      border-color: rgba(34, 197, 94, 0.50);
    }

    .island-badge.type-notification .island-ripple {
      border-color: rgba(0, 113, 227, 0.45);
    }

    .island-badge.type-security .island-ripple {
      border-color: rgba(239, 68, 68, 0.65);
    }

    @media (prefers-reduced-motion: no-preference) {
      .island-ripple.animate {
        animation: waterDropRipple 0.85s cubic-bezier(0.16, 1, 0.3, 1) forwards;
      }
    }

    @keyframes waterDropRipple {
      0% {
        transform: scale(0.85);
        opacity: 0.78;
      }
      100% {
        transform: scale(1.42);
        opacity: 0;
      }
    }

    .island-content {
      position: relative;
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 1px;
      text-align: start;
    }

    .island-title {
      font-size: 13.5px;
      font-weight: 700;
      line-height: 1.3;
      color: #1d1d1f;
      margin: 0;
      overflow-wrap: anywhere;
    }

    .island-body {
      font-size: 12px;
      font-weight: 500;
      line-height: 1.4;
      color: #52525b;
      margin: 0;
      overflow-wrap: anywhere;
    }

    .island-close {
      position: relative;
      flex-shrink: 0;
      width: 26px;
      height: 26px;
      border-radius: 50%;
      border: 1px solid rgba(15, 23, 42, 0.08);
      background: rgba(255, 255, 255, 0.56);
      color: #6e6e73;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      transition: background 0.18s ease, color 0.18s ease, transform 0.18s ease;
    }

    .island-close:hover {
      background: rgba(15, 23, 42, 0.09);
      color: #1d1d1f;
    }

    .island-close:focus-visible {
      outline: 2px solid #0071e3;
      outline-offset: 2px;
    }

    .island-close svg {
      width: 13px;
      height: 13px;
      display: block;
    }

    .island-progress-track {
      position: absolute;
      inset-inline: 24px;
      bottom: 3px;
      height: 2.5px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.06);
      overflow: hidden;
      pointer-events: none;
    }

    .island-progress-fill {
      width: 100%;
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, #8b4fd6, #0071e3);
      transform-origin: left center;
    }

    .island-pill[dir="rtl"] .island-progress-fill {
      transform-origin: right center;
    }

    .island-pill.type-online .island-progress-fill {
      background: linear-gradient(90deg, #22c55e, #10b981);
    }

    .island-pill.type-security {
      border-color: rgba(239, 68, 68, 0.45);
    }

    .island-pill.type-security .island-progress-fill {
      background: linear-gradient(90deg, #ef4444, #dc2626);
    }

    .island-pill.paused .island-progress-fill {
      animation-play-state: paused !important;
    }

    @keyframes islandCountdown {
      from { transform: scaleX(1); }
      to { transform: scaleX(0); }
    }

    @media (prefers-color-scheme: dark) {
      .island-pill {
        color: #f5f5f7;
        background: linear-gradient(
          145deg,
          rgba(32, 33, 42, 0.78) 0%,
          rgba(22, 23, 30, 0.68) 100%
        );
        border: 1px solid rgba(255, 255, 255, 0.20);
        box-shadow:
          0 22px 48px -12px rgba(0, 0, 0, 0.56),
          0 8px 20px -4px rgba(0, 0, 0, 0.34),
          inset 0 1px 0 rgba(255, 255, 255, 0.24),
          inset 0 -1px 0 rgba(255, 255, 255, 0.08);
      }

      .island-pill::before {
        background: radial-gradient(
          120% 70% at 50% 0%,
          rgba(255, 255, 255, 0.16) 0%,
          rgba(255, 255, 255, 0.04) 45%,
          rgba(255, 255, 255, 0) 75%
        );
      }

      .island-title {
        color: #f5f5f7;
      }

      .island-body {
        color: #a1a1aa;
      }

      .island-close {
        background: rgba(255, 255, 255, 0.10);
        border-color: rgba(255, 255, 255, 0.14);
        color: #d4d4d8;
      }

      .island-close:hover {
        background: rgba(255, 255, 255, 0.20);
        color: #ffffff;
      }

      .island-progress-track {
        background: rgba(255, 255, 255, 0.10);
      }
    }
  `

  islandLiveRegion = document.createElement('div')
  islandLiveRegion.className = 'sr-only'
  islandLiveRegion.setAttribute('aria-live', 'polite')
  islandLiveRegion.setAttribute('aria-atomic', 'true')

  islandPopover = document.createElement('div')
  islandPopover.id = 'island-popover'
  islandPopover.className = 'island-popover'
  islandPopover.setAttribute('popover', 'manual')
  islandPopover.setAttribute('role', 'region')
  islandPopover.setAttribute('aria-label', locale.notificationsRegion || 'Notifications')

  const pill = document.createElement('div')
  pill.className = 'island-pill'
  pill.id = 'island-pill'
  pill.setAttribute('dir', locale.dir || 'rtl')

  pill.innerHTML = `
    <div class="island-badge" id="island-badge">
      <div class="island-ripple" id="island-ripple"></div>
      <div id="island-icon-slot" style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;">${TUTOR_LOGO_SVG}</div>
    </div>
    <div class="island-content">
      <p class="island-title" id="island-title"></p>
      <p class="island-body" id="island-body"></p>
    </div>
    <button
      type="button"
      class="island-close"
      id="island-close"
      popovertarget="island-popover"
      popovertargetaction="hide"
      aria-label="${locale.closeNotification || 'Close notification'}"
    >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"/>
      </svg>
    </button>
    <div class="island-progress-track">
      <div class="island-progress-fill" id="island-progress-fill"></div>
    </div>
  `

  islandPopover.appendChild(pill)
  islandShadow.appendChild(style)
  if (customCursorCss) {
    const cursorStyle = document.createElement('style')
    cursorStyle.id = 'tutor-cursor-style'
    cursorStyle.textContent = customCursorCss.replace(/html,\s*body/g, ':host, .island-pill')
    islandShadow.appendChild(cursorStyle)
  }
  islandShadow.appendChild(islandLiveRegion)
  islandShadow.appendChild(islandPopover)

  const closeBtn = islandShadow.getElementById('island-close')
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    dismissDynamicIsland()
  })

  pill.addEventListener('click', () => {
    if (!activeIslandItem) return
    const item = activeIslandItem
    if (typeof item.onClick === 'function') {
      try {
        item.onClick()
      } catch (e) {}
    }
    if (item.url) {
      ipcRenderer.send('dynamic-island-navigate', item.url)
    }
    if (item.onClick || item.url) {
      dismissDynamicIsland()
    }
  })

  const pauseDismiss = () => {
    if (!activeIslandItem || isIslandPaused) return
    isIslandPaused = true
    pill.classList.add('paused')
    if (islandDismissTimer) {
      clearTimeout(islandDismissTimer)
      islandDismissTimer = null
      const elapsed = Date.now() - islandTimerStartedAt
      islandRemainingMs = Math.max(800, islandRemainingMs - elapsed)
    }
  }

  const resumeDismiss = () => {
    if (!activeIslandItem || !isIslandPaused) return
    // Stay paused if focus is still inside the island
    if (islandShadow.activeElement) return
    isIslandPaused = false
    pill.classList.remove('paused')
    islandTimerStartedAt = Date.now()
    islandDismissTimer = setTimeout(() => {
      dismissDynamicIsland()
    }, islandRemainingMs)
  }

  pill.addEventListener('mouseenter', pauseDismiss)
  pill.addEventListener('mouseleave', resumeDismiss)
  pill.addEventListener('focusin', (e) => {
    if (e.relatedTarget && !islandHost.contains(e.relatedTarget)) {
      previousFocusBeforeIsland = e.relatedTarget
    }
    pauseDismiss()
  })
  pill.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!islandShadow.activeElement) resumeDismiss()
    }, 0)
  })

  return islandHost
}

let previousFocusBeforeIsland = null

function announceIslandMessage (title, body) {
  const announcement = [title, body].filter(Boolean).join(' — ')
  if (!announcement) return
  if (typeof document.ariaNotify === 'function') {
    try {
      document.ariaNotify(announcement, { priority: 'normal' })
      return
    } catch (e) {}
  }
  if (islandLiveRegion) {
    islandLiveRegion.textContent = ''
    setTimeout(() => {
      if (islandLiveRegion) islandLiveRegion.textContent = announcement
    }, 30)
  }
}

function renderIslandItem (item) {
  const host = createDynamicIsland()
  const root = document.body || document.documentElement
  if (root && !host.isConnected) {
    root.appendChild(host)
  }

  activeIslandItem = item
  isIslandPaused = false

  const pill = islandShadow.getElementById('island-pill')
  const badge = islandShadow.getElementById('island-badge')
  const iconSlot = islandShadow.getElementById('island-icon-slot')
  const ripple = islandShadow.getElementById('island-ripple')
  const titleEl = islandShadow.getElementById('island-title')
  const bodyEl = islandShadow.getElementById('island-body')
  const progressFill = islandShadow.getElementById('island-progress-fill')

  const type = item.type || 'welcome'
  pill.className = `island-pill type-${type}`
  if (item.onClick || item.url) {
    pill.classList.add('is-clickable')
  }

  badge.className = `island-badge type-${type}`
  iconSlot.innerHTML = ''

  if (type === 'security') {
    iconSlot.innerHTML = '<span class="island-emoji-badge" role="img" aria-hidden="true">😡</span>'
  } else if (item.icon && typeof item.icon === 'string' && !item.icon.includes('notification-icon.png')) {
    const img = document.createElement('img')
    img.src = item.icon
    img.alt = ''
    img.onerror = () => {
      iconSlot.innerHTML = TUTOR_LOGO_SVG
    }
    iconSlot.appendChild(img)
  } else if (type === 'online' || type === 'success') {
    iconSlot.innerHTML = ONLINE_BADGE_SVG
  } else if (type === 'notification' || type === 'info') {
    iconSlot.innerHTML = BELL_BADGE_SVG
  } else {
    iconSlot.innerHTML = TUTOR_LOGO_SVG
  }

  titleEl.textContent = item.title || 'TutorHamster'
  bodyEl.textContent = item.body || ''
  bodyEl.style.display = item.body ? 'block' : 'none'

  // Trigger liquid drop ripple on icon badge
  ripple.classList.remove('animate')
  void ripple.offsetWidth
  ripple.classList.add('animate')

  // Animate bottom auto-dismiss progress hairline
  const duration = Math.max(2500, Number(item.duration) || 5200)
  islandRemainingMs = duration
  islandTimerStartedAt = Date.now()
  progressFill.style.animation = 'none'
  void progressFill.offsetWidth
  progressFill.style.animation = `islandCountdown ${duration}ms linear forwards`

  // Show in Top Layer using native popover="manual"
  try {
    if (typeof islandPopover.showPopover === 'function') {
      if (!islandPopover.matches(':popover-open')) {
        islandPopover.showPopover()
      }
    } else {
      islandPopover.classList.add('fallback-open')
    }
  } catch (e) {
    islandPopover.classList.add('fallback-open')
  }

  // Play soft water drop sound unless explicitly silenced
  if (!item.silent) {
    playWaterDropSound()
  }

  // Announce for assistive technology
  announceIslandMessage(item.title, item.body)

  // Acknowledge delivery to main process once visible on stable page
  if (item._deliveryId) {
    const ackId = item._deliveryId
    setTimeout(() => {
      if (activeIslandItem && activeIslandItem._deliveryId === ackId) {
        ipcRenderer.send('dynamic-island-ack', ackId)
      }
    }, 900)
  }

  if (islandDismissTimer) clearTimeout(islandDismissTimer)
  islandDismissTimer = setTimeout(() => {
    dismissDynamicIsland(item.id)
  }, duration)
}

function dismissDynamicIsland (targetId) {
  if (!activeIslandItem) return
  if (targetId && activeIslandItem.id !== targetId) {
    const idx = islandQueue.findIndex(q => q.id === targetId)
    if (idx !== -1) islandQueue.splice(idx, 1)
    return
  }

  if (islandDismissTimer) {
    clearTimeout(islandDismissTimer)
    islandDismissTimer = null
  }

  const finishedItem = activeIslandItem
  const wasFocusedInside = Boolean(islandShadow && islandShadow.activeElement)
  activeIslandItem = null
  isIslandPaused = false

  if (islandPopover) {
    try {
      if (typeof islandPopover.hidePopover === 'function' && islandPopover.matches(':popover-open')) {
        islandPopover.hidePopover()
      }
    } catch (e) {}
    islandPopover.classList.remove('fallback-open')
  }

  if (typeof finishedItem.onClose === 'function') {
    try {
      finishedItem.onClose()
    } catch (e) {}
  }

  if (islandQueue.length > 0) {
    const nextItem = islandQueue.shift()
    setTimeout(() => {
      renderIslandItem(nextItem)
    }, 340)
  } else if (wasFocusedInside && previousFocusBeforeIsland && typeof previousFocusBeforeIsland.focus === 'function') {
    try {
      previousFocusBeforeIsland.focus()
    } catch (e) {}
    previousFocusBeforeIsland = null
  }
}

function enqueueDynamicIsland (payload = {}) {
  if (window.location.href.includes('offline.html')) return null
  const item = {
    id: islandNextId++,
    _deliveryId: payload._deliveryId || null,
    type: payload.type || 'notification',
    title: payload.title || 'TutorHamster',
    body: payload.body || payload.message || '',
    icon: payload.icon || '',
    url: payload.url || '',
    silent: Boolean(payload.silent),
    duration: payload.duration || 5200,
    onClick: payload.onClick || null,
    onClose: payload.onClose || null
  }

  // Deduplicate if the same main-process deliveryId is already active or queued
  if (item._deliveryId) {
    if (
      (activeIslandItem && activeIslandItem._deliveryId === item._deliveryId) ||
      islandQueue.some(q => q._deliveryId === item._deliveryId)
    ) {
      return item.id
    }
  }

  const mountAndShow = () => {
    if (payload.immediate) {
      renderIslandItem(item)
    } else if (activeIslandItem) {
      islandQueue.push(item)
    } else {
      renderIslandItem(item)
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountAndShow, { once: true })
  } else {
    mountAndShow()
  }

  return item.id
}

ipcRenderer.on('show-dynamic-island', (event, payload) => {
  enqueueDynamicIsland(payload)
})

window.addEventListener('DOMContentLoaded', () => {
  if (!window.location.href.includes('offline.html')) {
    ipcRenderer.send('dynamic-island-ready')
  }
})

window.addEventListener('load', () => {
  if (!window.location.href.includes('offline.html')) {
    ipcRenderer.send('dynamic-island-ready')
  }
})

// Expose Dynamic Island API to the web page (e.g., Laravel Reverb / Echo notifications)
try {
  contextBridge.exposeInMainWorld('tutorIsland', {
    show: (payload, onClick, onClose) => {
      if (!payload || typeof payload !== 'object') return null
      // If app window is minimized, hidden to tray, or unfocused, show external floating Dynamic Island on desktop
      let useExternal = Boolean(payload.forceExternal)
      if (!useExternal) {
        try {
          useExternal = Boolean(ipcRenderer.sendSync('should-use-external-island'))
        } catch (e) {}
      }
      if (useExternal) {
        ipcRenderer.send('show-external-dynamic-island', {
          type: payload.type || 'notification',
          title: payload.title || 'TutorHamster',
          body: payload.body || payload.message || '',
          icon: payload.icon || '',
          url: payload.url || '',
          silent: Boolean(payload.silent),
          duration: payload.duration || 5500
        })
        return 'external'
      }
      return enqueueDynamicIsland({ ...payload, onClick, onClose })
    },
    dismiss: (id) => dismissDynamicIsland(id),
    playDropSound: () => playWaterDropSound()
  })
} catch (e) {}

// Intercept browser window.Notification so web notifications NEVER trigger Windows native toasts
// and instead appear cleanly inside our frosted-glass Dynamic Island with the water drop sound
try {
  webFrame.executeJavaScript(`
    (function () {
      if (window.__tutorIslandNotificationInstalled) return;
      window.__tutorIslandNotificationInstalled = true;

      class DynamicIslandNotification extends EventTarget {
        constructor(title, options = {}) {
          super();
          this.title = String(title || 'TutorHamster');
          this.body = options && options.body ? String(options.body) : '';
          this.icon = options && options.icon ? String(options.icon) : '';
          this.tag = options && options.tag ? String(options.tag) : '';
          this.data = options ? options.data : null;
          this.silent = Boolean(options && options.silent);
          this.onclick = null;
          this.onclose = null;
          this.onshow = null;
          this.onerror = null;

          const self = this;
          this._islandId = window.tutorIsland && typeof window.tutorIsland.show === 'function'
            ? window.tutorIsland.show(
                {
                  type: (options && options.type) || 'notification',
                  title: this.title,
                  body: this.body,
                  icon: this.icon,
                  url: (options && options.data && options.data.url) || (options && options.url) || '',
                  silent: this.silent,
                  duration: (options && options.duration) || 5500
                },
                function () {
                  const ev = new Event('click');
                  self.dispatchEvent(ev);
                  if (typeof self.onclick === 'function') self.onclick(ev);
                },
                function () {
                  const ev = new Event('close');
                  self.dispatchEvent(ev);
                  if (typeof self.onclose === 'function') self.onclose(ev);
                }
              )
            : null;

          setTimeout(() => {
            const ev = new Event('show');
            this.dispatchEvent(ev);
            if (typeof this.onshow === 'function') this.onshow(ev);
          }, 0);
        }

        close() {
          if (this._islandId && window.tutorIsland && typeof window.tutorIsland.dismiss === 'function') {
            window.tutorIsland.dismiss(this._islandId);
          }
        }

        static get permission() {
          return 'granted';
        }

        static requestPermission(callback) {
          if (typeof callback === 'function') {
            setTimeout(() => callback('granted'), 0);
          }
          return Promise.resolve('granted');
        }
      }

      try {
        Object.defineProperty(window, 'Notification', {
          value: DynamicIslandNotification,
          configurable: true,
          writable: true
        });
      } catch (e) {
        window.Notification = DynamicIslandNotification;
      }
    })();
  `).catch(() => {})
} catch (e) {}

// ==========================================
// Safari-Style Floating Navigation Pill
// (Centered, 10s Auto-Hide, Smooth Drag Anywhere, Reappears on Reload)
// ==========================================
let safariNavHost = null
let safariNavShadow = null
let safariNavIdleTimer = null
let safariNavHidden = false
let safariNavHovered = false
let safariNavDragging = false
let safariNavCustomPos = false
let safariSettingsOpen = false
let safariNavPos = { x: 0, y: 0 }
const SAFARI_IDLE_MS = 10000

const APP_LANGUAGES = [
  { code: 'ar', label: 'العربية', short: 'AR' },
  { code: 'en', label: 'English', short: 'EN' },
  { code: 'de', label: 'Deutsch', short: 'DE' },
  { code: 'es', label: 'Español', short: 'ES' },
  { code: 'fr', label: 'Français', short: 'FR' }
]

function clampSafariPosition (x, y) {
  const pill = safariNavShadow && safariNavShadow.getElementById('safari-pill')
  const rect = pill ? pill.getBoundingClientRect() : { width: 148, height: 44 }
  const w = rect.width || 148
  const h = rect.height || 44
  const margin = 12
  const maxX = Math.max(margin, window.innerWidth - w - margin)
  const maxY = Math.max(margin, window.innerHeight - h - margin)
  return {
    x: Math.max(margin, Math.min(maxX, x)),
    y: Math.max(margin, Math.min(maxY, y))
  }
}

function getCenteredSafariPosition () {
  const pill = safariNavShadow && safariNavShadow.getElementById('safari-pill')
  const rect = pill ? pill.getBoundingClientRect() : { width: 148, height: 44 }
  const w = rect.width || 148
  const h = rect.height || 44
  return clampSafariPosition(
    Math.round((window.innerWidth - w) / 2),
    Math.round(window.innerHeight - h - 16)
  )
}

function applySafariPosition (x, y, instant = false) {
  const stage = safariNavShadow && safariNavShadow.getElementById('safari-stage')
  if (!stage) return
  const clamped = clampSafariPosition(x, y)
  safariNavPos = clamped
  stage.classList.toggle('is-dragging', instant)
  stage.style.setProperty('--nav-x', `${clamped.x}px`)
  stage.style.setProperty('--nav-y', `${clamped.y}px`)
}

function scheduleSafariAutoHide () {
  if (safariNavIdleTimer) {
    clearTimeout(safariNavIdleTimer)
    safariNavIdleTimer = null
  }
  if (safariNavHovered || safariNavDragging || safariSettingsOpen) return
  if (safariNavShadow && safariNavShadow.activeElement) return

  safariNavIdleTimer = setTimeout(() => {
    hideSafariNavBar()
  }, SAFARI_IDLE_MS)
}

function hideSafariNavBar () {
  if (safariNavHovered || safariNavDragging || safariSettingsOpen) return
  if (safariNavShadow && safariNavShadow.activeElement) return
  const stage = safariNavShadow && safariNavShadow.getElementById('safari-stage')
  if (!stage) return
  safariNavHidden = true
  stage.classList.add('is-hidden')
}

function showSafariNavBar (resetToCenter = false, instantPlacement = false) {
  const stage = safariNavShadow && safariNavShadow.getElementById('safari-stage')
  if (!stage) return
  if (resetToCenter || !safariNavCustomPos) {
    safariNavCustomPos = false
    const centered = getCenteredSafariPosition()
    applySafariPosition(centered.x, centered.y, instantPlacement)
  } else {
    applySafariPosition(safariNavPos.x, safariNavPos.y, instantPlacement)
  }
  if (instantPlacement) {
    void stage.offsetWidth
    stage.classList.remove('is-dragging')
  }
  safariNavHidden = false
  stage.classList.remove('is-hidden')
  scheduleSafariAutoHide()
}

function createSafariNavBar () {
  if (safariNavHost && safariNavShadow) return safariNavHost
  if (isOfflinePage) return null

  const locale = {
    dir: 'rtl',
    navBarLabel: 'شريط التنقل',
    navBack: 'رجوع',
    navForward: 'تقدم',
    navReload: 'تحديث الصفحة',
    ...localeData
  }
  const isRtl = (locale.dir || 'rtl') === 'rtl'

  safariNavHost = document.createElement('tutor-safari-nav')
  safariNavShadow = safariNavHost.attachShadow({ mode: 'closed' })

  const style = document.createElement('style')
  style.textContent = `
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      width: 0;
      height: 0;
      overflow: visible;
      z-index: 2147483640;
      pointer-events: none;
      font-family: 'Baloo Bhaijaan 2', -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif;
    }

    .safari-stage {
      position: fixed;
      top: 0;
      left: 0;
      width: fit-content;
      height: fit-content;
      pointer-events: none;
      opacity: 1;
      transform: translate3d(var(--nav-x, 0px), var(--nav-y, 0px), 0) scale(1);
      transition:
        transform 0.38s cubic-bezier(0.22, 1.18, 0.36, 1),
        opacity 0.34s ease;
      will-change: transform, opacity;
    }

    .safari-stage.is-dragging {
      transition: transform 0.05s linear, opacity 0.2s ease;
    }

    .safari-stage.is-hidden {
      opacity: 0;
      pointer-events: none;
      transform: translate3d(var(--nav-x, 0px), calc(var(--nav-y, 0px) + 18px), 0) scale(0.90);
    }

    .safari-stage.is-hidden .safari-pill {
      pointer-events: none;
    }

    @media (prefers-reduced-motion: reduce) {
      .safari-stage {
        transition: opacity 0.16s ease;
      }
      .safari-stage.is-hidden {
        transform: translate3d(var(--nav-x, 0px), var(--nav-y, 0px), 0);
      }
    }

    .safari-pill {
      position: relative;
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 44px;
      padding: 0 8px;
      border-radius: 999px;
      background: linear-gradient(
        145deg,
        rgba(255, 255, 255, 0.78) 0%,
        rgba(246, 248, 253, 0.64) 100%
      );
      backdrop-filter: blur(26px) saturate(210%) brightness(1.04);
      -webkit-backdrop-filter: blur(26px) saturate(210%) brightness(1.04);
      border: 1px solid rgba(255, 255, 255, 0.84);
      box-shadow:
        0 14px 34px -10px rgba(15, 23, 42, 0.22),
        0 4px 12px -4px rgba(15, 23, 42, 0.08),
        inset 0 1.5px 0 rgba(255, 255, 255, 0.94),
        inset 0 -1px 0 rgba(255, 255, 255, 0.28);
      opacity: 0.90;
      transition: opacity 0.22s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s ease;
      user-select: none;
      touch-action: none;
    }

    .safari-pill::before {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: inherit;
      background: radial-gradient(
        120% 75% at 50% 0%,
        rgba(255, 255, 255, 0.62) 0%,
        rgba(255, 255, 255, 0) 70%
      );
      pointer-events: none;
    }

    .safari-pill:hover {
      opacity: 1;
      box-shadow:
        0 18px 40px -10px rgba(15, 23, 42, 0.28),
        0 6px 16px -4px rgba(15, 23, 42, 0.12),
        inset 0 1.5px 0 rgba(255, 255, 255, 0.98),
        inset 0 -1px 0 rgba(255, 255, 255, 0.34);
    }

    .safari-stage.is-dragging .safari-pill {
      opacity: 1;
      transform: scale(1.04);
      box-shadow:
        0 24px 50px -10px rgba(15, 23, 42, 0.34),
        0 8px 22px -4px rgba(15, 23, 42, 0.16),
        inset 0 1.5px 0 rgba(255, 255, 255, 0.98);
    }

    .safari-grip {
      position: relative;
      width: 22px;
      height: 30px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: rgba(29, 29, 31, 0.38);
      border-radius: 999px;
      cursor: grab;
      transition: color 0.18s ease, background 0.18s ease;
    }

    .safari-grip:hover {
      color: rgba(29, 29, 31, 0.72);
      background: rgba(15, 23, 42, 0.06);
    }

    .safari-stage.is-dragging .safari-grip {
      cursor: grabbing;
      color: #0071e3;
    }

    .safari-grip svg {
      width: 14px;
      height: 14px;
      display: block;
    }

    .safari-btn {
      position: relative;
      width: 34px;
      height: 34px;
      border-radius: 50%;
      border: none;
      background: transparent;
      color: #1d1d1f;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      cursor: pointer;
      transition: background 0.18s ease, color 0.18s ease, transform 0.16s ease, opacity 0.18s ease;
    }

    .safari-btn:hover:not(:disabled) {
      background: rgba(15, 23, 42, 0.08);
      color: #0071e3;
    }

    .safari-btn:active:not(:disabled) {
      transform: scale(0.90);
    }

    .safari-btn:focus-visible {
      outline: 2px solid #0071e3;
      outline-offset: 2px;
    }

    .safari-btn:disabled {
      opacity: 0.32;
      pointer-events: none;
    }

    .safari-btn svg {
      width: 17px;
      height: 17px;
      display: block;
    }

    .safari-divider {
      width: 1px;
      height: 18px;
      background: rgba(15, 23, 42, 0.12);
      margin: 0 2px;
      flex-shrink: 0;
    }

    .safari-btn.spinning svg {
      animation: safariSpin 0.65s cubic-bezier(0.22, 1, 0.36, 1);
    }

    @keyframes safariSpin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    @media (prefers-color-scheme: dark) {
      .safari-pill {
        background: linear-gradient(
          145deg,
          rgba(34, 35, 44, 0.78) 0%,
          rgba(22, 23, 30, 0.68) 100%
        );
        border: 1px solid rgba(255, 255, 255, 0.20);
        box-shadow:
          0 16px 38px -10px rgba(0, 0, 0, 0.56),
          0 6px 16px -4px rgba(0, 0, 0, 0.34),
          inset 0 1px 0 rgba(255, 255, 255, 0.24),
          inset 0 -1px 0 rgba(255, 255, 255, 0.08);
      }

      .safari-pill::before {
        background: radial-gradient(
          120% 75% at 50% 0%,
          rgba(255, 255, 255, 0.16) 0%,
          rgba(255, 255, 255, 0) 70%
        );
      }

      .safari-grip {
        color: rgba(245, 245, 247, 0.42);
      }

      .safari-grip:hover {
        color: rgba(245, 245, 247, 0.85);
        background: rgba(255, 255, 255, 0.12);
      }

      .safari-btn {
        color: #f5f5f7;
      }

      .safari-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.14);
        color: #60a5fa;
      }

      .safari-divider {
        background: rgba(255, 255, 255, 0.16);
      }
    }

    .safari-btn.is-active {
      background: rgba(0, 113, 227, 0.14);
      color: #0071e3;
    }

    .safari-settings-menu {
      position: absolute;
      left: 50%;
      bottom: calc(100% + 10px);
      width: 248px;
      padding: 8px;
      border-radius: 22px;
      pointer-events: none;
      opacity: 0;
      transform: translateX(-50%) translateY(8px) scale(0.94);
      transform-origin: bottom center;
      background: linear-gradient(
        145deg,
        rgba(255, 255, 255, 0.90) 0%,
        rgba(246, 248, 254, 0.82) 100%
      );
      backdrop-filter: blur(28px) saturate(210%) brightness(1.04);
      -webkit-backdrop-filter: blur(28px) saturate(210%) brightness(1.04);
      border: 1px solid rgba(255, 255, 255, 0.88);
      box-shadow:
        0 22px 48px -12px rgba(15, 23, 42, 0.26),
        0 6px 18px -4px rgba(15, 23, 42, 0.10),
        inset 0 1.5px 0 rgba(255, 255, 255, 0.96);
      color: #1d1d1f;
      transition: opacity 0.22s ease, transform 0.28s cubic-bezier(0.22, 1.18, 0.36, 1);
      user-select: none;
    }

    .safari-settings-menu.open-below {
      bottom: auto;
      top: calc(100% + 10px);
      transform: translateX(-50%) translateY(-8px) scale(0.94);
      transform-origin: top center;
    }

    .safari-settings-menu.open {
      opacity: 1;
      pointer-events: auto;
      transform: translateX(-50%) translateY(0) scale(1);
    }

    .settings-academy-card {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 10px;
      margin-bottom: 6px;
      border-radius: 14px;
      background: rgba(15, 23, 42, 0.045);
      border: 1px solid rgba(15, 23, 42, 0.06);
    }

    .settings-academy-avatar {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      background: linear-gradient(145deg, rgba(0, 113, 227, 0.14), rgba(79, 70, 229, 0.10));
      border: 1px solid rgba(0, 113, 227, 0.16);
      color: #0071e3;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      flex-shrink: 0;
    }

    .settings-academy-avatar img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }

    .settings-academy-avatar svg {
      width: 18px;
      height: 18px;
    }

    .settings-academy-meta {
      min-width: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }

    .settings-academy-name {
      font-size: 13px;
      font-weight: 800;
      color: #1d1d1f;
      line-height: 1.25;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .settings-academy-domain {
      font-size: 10.5px;
      font-weight: 600;
      color: #6e6e73;
      direction: ltr;
      text-align: start;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .safari-settings-menu[dir="rtl"] .settings-academy-domain {
      text-align: right;
    }

    .settings-lang-toggle {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 9px 10px;
      border-radius: 13px;
      border: none;
      background: transparent;
      color: #1d1d1f;
      font-family: inherit;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      transition: background 0.16s ease, color 0.16s ease;
    }

    .settings-lang-toggle:hover {
      background: rgba(15, 23, 42, 0.06);
    }

    .settings-lang-toggle.expanded {
      background: rgba(0, 113, 227, 0.09);
      color: #0071e3;
    }

    .settings-lang-toggle-start {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }

    .settings-lang-toggle-start svg {
      width: 16px;
      height: 16px;
      flex-shrink: 0;
    }

    .settings-lang-toggle-end {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: #6e6e73;
    }

    .settings-lang-toggle.expanded .settings-lang-toggle-end {
      color: #0071e3;
    }

    .settings-active-flag {
      width: 18px;
      height: 13px;
      border-radius: 3px;
      object-fit: cover;
      border: 1px solid rgba(15, 23, 42, 0.12);
      display: block;
    }

    .settings-lang-chevron {
      width: 14px;
      height: 14px;
      transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
    }

    .settings-lang-toggle.expanded .settings-lang-chevron {
      transform: rotate(180deg);
    }

    .lang-submenu-wrap {
      display: grid;
      grid-template-rows: 0fr;
      opacity: 0;
      transition: grid-template-rows 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, margin-top 0.2s ease;
      margin-top: 0;
    }

    .lang-submenu-wrap.expanded {
      grid-template-rows: 1fr;
      opacity: 1;
      margin-top: 6px;
    }

    .lang-submenu-inner {
      overflow: hidden;
    }

    .lang-list {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding-top: 4px;
      border-top: 1px solid rgba(15, 23, 42, 0.08);
    }

    .settings-menu-divider {
      height: 1px;
      background: rgba(15, 23, 42, 0.08);
      margin: 5px 6px;
    }

    .settings-action-btn {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 9px 10px;
      border-radius: 13px;
      border: none;
      background: transparent;
      color: #1d1d1f;
      font-family: inherit;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      transition: background 0.16s ease, color 0.16s ease, transform 0.14s ease;
    }

    .settings-action-btn:hover {
      background: rgba(0, 113, 227, 0.09);
      color: #0071e3;
    }

    .settings-action-btn:active {
      transform: scale(0.98);
    }

    .settings-action-start {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }

    .settings-action-start svg {
      width: 16px;
      height: 16px;
      flex-shrink: 0;
    }

    .lang-option {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 10px;
      border-radius: 12px;
      border: none;
      background: transparent;
      color: #1d1d1f;
      font-family: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.16s ease, color 0.16s ease, transform 0.14s ease;
    }

    .lang-option:hover {
      background: rgba(15, 23, 42, 0.06);
    }

    .lang-option:active {
      transform: scale(0.98);
    }

    .lang-option.active {
      background: rgba(0, 113, 227, 0.11);
      color: #0071e3;
    }

    .lang-meta {
      display: inline-flex;
      align-items: center;
      gap: 9px;
    }

    .lang-flag {
      width: 22px;
      height: 16px;
      border-radius: 4px;
      object-fit: cover;
      flex-shrink: 0;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22);
      border: 1px solid rgba(15, 23, 42, 0.10);
      display: block;
    }

    .lang-code {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.4px;
      padding: 2px 6px;
      border-radius: 6px;
      background: rgba(15, 23, 42, 0.07);
      color: #52525b;
    }

    .lang-option.active .lang-code {
      background: rgba(0, 113, 227, 0.16);
      color: #0071e3;
    }

    .lang-check {
      width: 15px;
      height: 15px;
      opacity: 0;
      color: #0071e3;
      flex-shrink: 0;
      transition: opacity 0.16s ease;
    }

    .lang-option.active .lang-check {
      opacity: 1;
    }

    @media (prefers-color-scheme: dark) {
      .safari-btn.is-active {
        background: rgba(96, 165, 250, 0.22);
        color: #93c5fd;
      }

      .safari-settings-menu {
        background: linear-gradient(
          145deg,
          rgba(32, 33, 42, 0.88) 0%,
          rgba(20, 21, 28, 0.82) 100%
        );
        border: 1px solid rgba(255, 255, 255, 0.20);
        box-shadow:
          0 24px 54px -12px rgba(0, 0, 0, 0.62),
          0 8px 20px -4px rgba(0, 0, 0, 0.36),
          inset 0 1px 0 rgba(255, 255, 255, 0.22);
        color: #f5f5f7;
      }

      .settings-academy-card {
        background: rgba(255, 255, 255, 0.07);
        border-color: rgba(255, 255, 255, 0.10);
      }

      .settings-academy-avatar {
        background: linear-gradient(145deg, rgba(96, 165, 250, 0.22), rgba(129, 140, 248, 0.16));
        border-color: rgba(96, 165, 250, 0.28);
        color: #93c5fd;
      }

      .settings-academy-name {
        color: #f5f5f7;
      }

      .settings-academy-domain {
        color: #a1a1aa;
      }

      .settings-lang-toggle {
        color: #f5f5f7;
      }

      .settings-lang-toggle:hover {
        background: rgba(255, 255, 255, 0.10);
      }

      .settings-lang-toggle.expanded {
        background: rgba(96, 165, 250, 0.20);
        color: #93c5fd;
      }

      .settings-lang-toggle-end {
        color: #a1a1aa;
      }

      .settings-lang-toggle.expanded .settings-lang-toggle-end {
        color: #93c5fd;
      }

      .lang-list {
        border-top-color: rgba(255, 255, 255, 0.10);
      }

      .settings-menu-divider {
        background: rgba(255, 255, 255, 0.10);
      }

      .settings-action-btn {
        color: #f5f5f7;
      }

      .settings-action-btn:hover {
        background: rgba(96, 165, 250, 0.18);
        color: #93c5fd;
      }

      .lang-option {
        color: #f5f5f7;
      }

      .lang-option:hover {
        background: rgba(255, 255, 255, 0.10);
      }

      .lang-option.active {
        background: rgba(96, 165, 250, 0.20);
        color: #93c5fd;
      }

      .lang-code {
        background: rgba(255, 255, 255, 0.10);
        color: #d4d4d8;
      }

      .lang-option.active .lang-code {
        background: rgba(96, 165, 250, 0.26);
        color: #93c5fd;
      }

      .lang-flag {
        border-color: rgba(255, 255, 255, 0.18);
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
      }

      .lang-check {
        color: #93c5fd;
      }
    }
  `

  const gripIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="4" r="1.25"/><circle cx="10.5" cy="4" r="1.25"/><circle cx="5.5" cy="8" r="1.25"/><circle cx="10.5" cy="8" r="1.25"/><circle cx="5.5" cy="12" r="1.25"/><circle cx="10.5" cy="12" r="1.25"/></svg>'

  const backIcon = isRtl
    ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8.25 4.5 7.5 7.5-7.5 7.5"/></svg>'
    : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.75 19.5 8.25 12l7.5-7.5"/></svg>'

  const forwardIcon = isRtl
    ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.75 19.5 8.25 12l7.5-7.5"/></svg>'
    : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8.25 4.5 7.5 7.5-7.5 7.5"/></svg>'

  const reloadIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"/></svg>'

  const settingsIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z"/><path d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"/></svg>'

  const globeIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M11.5 3a17 17 0 0 0 0 18M12.5 3a17 17 0 0 1 0 18"/></svg>'

  const academyFallbackIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 8l10 5 10-5-10-5Z"/><path d="M6 10.5v5.25c0 1.24 2.69 2.75 6 2.75s6-1.51 6-2.75V10.5"/></svg>'

  const chevronDownIcon = '<svg class="settings-lang-chevron" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>'

  const switchAcademyIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5"/></svg>'

  const checkIcon = '<svg class="lang-check" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12.75l6 6 9-13.5"/></svg>'

  const stage = document.createElement('div')
  stage.className = 'safari-stage is-hidden'
  stage.id = 'safari-stage'

  const settingsMenu = document.createElement('div')
  settingsMenu.className = 'safari-settings-menu'
  settingsMenu.id = 'safari-settings-menu'
  settingsMenu.setAttribute('role', 'menu')
  settingsMenu.setAttribute('dir', locale.dir || 'rtl')

  const currentLangCode = (locale.lang || 'ar').toLowerCase()
  const activeFlagSrc = languageFlags[currentLangCode] || ''
  const langButtonsHtml = APP_LANGUAGES.map((item) => {
    const flagSrc = languageFlags[item.code]
    const leadingBadge = flagSrc
      ? `<img class="lang-flag" src="${flagSrc}" alt="" aria-hidden="true">`
      : `<span class="lang-code">${item.short}</span>`
    return `
    <button
      type="button"
      class="lang-option${item.code === currentLangCode ? ' active' : ''}"
      role="menuitemradio"
      aria-checked="${item.code === currentLangCode ? 'true' : 'false'}"
      data-lang="${item.code}"
    >
      <span class="lang-meta">
        ${leadingBadge}
        <span>${item.label}</span>
      </span>
      ${checkIcon}
    </button>
  `
  }).join('')

  settingsMenu.innerHTML = `
    <div class="settings-academy-card" id="settings-academy-card">
      <div class="settings-academy-avatar" id="settings-academy-avatar">${academyFallbackIcon}</div>
      <div class="settings-academy-meta">
        <div class="settings-academy-name" id="settings-academy-name"></div>
        <div class="settings-academy-domain" id="settings-academy-domain"></div>
      </div>
    </div>
    <button type="button" class="settings-lang-toggle" id="settings-lang-toggle" aria-expanded="false" aria-controls="settings-lang-submenu">
      <span class="settings-lang-toggle-start">
        ${globeIcon}
        <span id="settings-lang-title">${locale.settingsLanguageLabel || 'اللغة'}</span>
      </span>
      <span class="settings-lang-toggle-end">
        <img class="settings-active-flag" id="settings-active-flag" src="${activeFlagSrc}" alt="" aria-hidden="true" style="${activeFlagSrc ? '' : 'display:none;'}">
        ${chevronDownIcon}
      </span>
    </button>
    <div class="lang-submenu-wrap" id="settings-lang-submenu">
      <div class="lang-submenu-inner">
        <div class="lang-list" id="settings-lang-list">
          ${langButtonsHtml}
        </div>
      </div>
    </div>
    <div class="settings-menu-divider" aria-hidden="true"></div>
    <button type="button" class="settings-action-btn" id="settings-change-academy" role="menuitem">
      <span class="settings-action-start">
        ${switchAcademyIcon}
        <span id="settings-change-academy-label">${locale.settingsChangeAcademy || 'تغيير الأكاديمية'}</span>
      </span>
    </button>
  `

  const nav = document.createElement('nav')
  nav.className = 'safari-pill'
  nav.id = 'safari-pill'
  nav.setAttribute('dir', locale.dir || 'rtl')
  nav.setAttribute('aria-label', locale.navBarLabel || 'Navigation bar')

  nav.innerHTML = `
    <span class="safari-grip cursor-move" id="safari-grip" aria-hidden="true">${gripIcon}</span>
    <button type="button" class="safari-btn" id="nav-back" title="${locale.navBack || 'Back'}" aria-label="${locale.navBack || 'Back'}">
      ${backIcon}
    </button>
    <button type="button" class="safari-btn" id="nav-forward" title="${locale.navForward || 'Forward'}" aria-label="${locale.navForward || 'Forward'}">
      ${forwardIcon}
    </button>
    <span class="safari-divider" aria-hidden="true"></span>
    <button type="button" class="safari-btn" id="nav-reload" title="${locale.navReload || 'Reload page'}" aria-label="${locale.navReload || 'Reload page'}">
      ${reloadIcon}
    </button>
    <button type="button" class="safari-btn" id="nav-settings" title="${locale.navSettings || 'Settings'}" aria-label="${locale.navSettings || 'Settings'}" aria-haspopup="menu" aria-expanded="false">
      ${settingsIcon}
    </button>
  `

  stage.appendChild(settingsMenu)
  stage.appendChild(nav)
  safariNavShadow.appendChild(style)
  if (customCursorCss) {
    const cursorStyle = document.createElement('style')
    cursorStyle.id = 'tutor-cursor-style'
    cursorStyle.textContent = customCursorCss.replace(/html,\s*body/g, ':host, .safari-pill, .safari-settings-menu')
    safariNavShadow.appendChild(cursorStyle)
  }
  safariNavShadow.appendChild(stage)

  const grip = safariNavShadow.getElementById('safari-grip')
  const btnBack = safariNavShadow.getElementById('nav-back')
  const btnForward = safariNavShadow.getElementById('nav-forward')
  const btnReload = safariNavShadow.getElementById('nav-reload')
  const btnSettings = safariNavShadow.getElementById('nav-settings')
  const langToggleBtn = safariNavShadow.getElementById('settings-lang-toggle')
  const langSubmenu = safariNavShadow.getElementById('settings-lang-submenu')
  const changeAcademyBtn = safariNavShadow.getElementById('settings-change-academy')
  let langSubmenuExpanded = false

  const syncAcademyCard = (academy) => {
    const nameEl = safariNavShadow.getElementById('settings-academy-name')
    const domainEl = safariNavShadow.getElementById('settings-academy-domain')
    const avatarEl = safariNavShadow.getElementById('settings-academy-avatar')
    if (nameEl) {
      nameEl.textContent = (academy && academy.academy_name) ? academy.academy_name : 'TutorHamster'
    }
    if (domainEl) {
      const domainTxt = (academy && academy.domain) ? academy.domain : ''
      domainEl.textContent = domainTxt
      domainEl.style.display = domainTxt ? 'block' : 'none'
    }
    if (avatarEl) {
      const logoUrl = (academy && typeof academy.academy_logo_url === 'string') ? academy.academy_logo_url.trim() : ''
      avatarEl.innerHTML = ''
      if (logoUrl && /^https?:\/\//i.test(logoUrl)) {
        const img = document.createElement('img')
        img.src = logoUrl
        img.alt = ''
        img.addEventListener('error', () => {
          avatarEl.innerHTML = academyFallbackIcon
        })
        avatarEl.appendChild(img)
      } else {
        avatarEl.innerHTML = academyFallbackIcon
      }
    }
  }

  syncAcademyCard(savedAcademyData)
  safariNavShadow._syncAcademyCard = syncAcademyCard

  const setLangSubmenuExpanded = (expanded) => {
    langSubmenuExpanded = Boolean(expanded)
    if (langToggleBtn) {
      langToggleBtn.classList.toggle('expanded', langSubmenuExpanded)
      langToggleBtn.setAttribute('aria-expanded', langSubmenuExpanded ? 'true' : 'false')
    }
    if (langSubmenu) {
      langSubmenu.classList.toggle('expanded', langSubmenuExpanded)
    }
    if (safariSettingsOpen) {
      const threshold = langSubmenuExpanded ? 330 : 165
      settingsMenu.classList.toggle('open-below', safariNavPos.y < threshold)
    }
  }

  const closeSettingsMenu = () => {
    if (!safariSettingsOpen) return
    safariSettingsOpen = false
    setLangSubmenuExpanded(false)
    settingsMenu.classList.remove('open')
    btnSettings.classList.remove('is-active')
    btnSettings.setAttribute('aria-expanded', 'false')
    scheduleSafariAutoHide()
  }

  const openSettingsMenu = () => {
    safariSettingsOpen = true
    setLangSubmenuExpanded(false)
    if (safariNavIdleTimer) {
      clearTimeout(safariNavIdleTimer)
      safariNavIdleTimer = null
    }
    // Flip below if the floating bar was dragged near the top of the screen
    const shouldOpenBelow = safariNavPos.y < 165
    settingsMenu.classList.toggle('open-below', shouldOpenBelow)
    settingsMenu.classList.add('open')
    btnSettings.classList.add('is-active')
    btnSettings.setAttribute('aria-expanded', 'true')
  }

  // Smooth free-position dragging across the entire viewport (prevents blocking content underneath)
  let pointerId = null
  let dragStartX = 0
  let dragStartY = 0
  let originX = 0
  let originY = 0
  let movedEnough = false
  let suppressNextClick = false

  nav.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    pointerId = e.pointerId
    dragStartX = e.clientX
    dragStartY = e.clientY
    originX = safariNavPos.x
    originY = safariNavPos.y
    movedEnough = false
    if (safariNavIdleTimer) {
      clearTimeout(safariNavIdleTimer)
      safariNavIdleTimer = null
    }
  })

  window.addEventListener('pointermove', (e) => {
    if (pointerId === null || e.pointerId !== pointerId) return
    const dx = e.clientX - dragStartX
    const dy = e.clientY - dragStartY
    if (!movedEnough && Math.hypot(dx, dy) > 5) {
      movedEnough = true
      safariNavDragging = true
      safariNavCustomPos = true
      suppressNextClick = true
      closeSettingsMenu()
    }
    if (movedEnough) {
      applySafariPosition(originX + dx, originY + dy, true)
    }
  })

  const endDrag = (e) => {
    if (pointerId === null || (e && e.pointerId !== undefined && e.pointerId !== pointerId)) return
    pointerId = null
    if (safariNavDragging) {
      safariNavDragging = false
      // Smooth spring settle at final clamped coordinates
      applySafariPosition(safariNavPos.x, safariNavPos.y, false)
      setTimeout(() => { suppressNextClick = false }, 50)
    }
    scheduleSafariAutoHide()
  }

  window.addEventListener('pointerup', endDrag)
  window.addEventListener('pointercancel', endDrag)

  // Double-click grip handle to glide smoothly back to bottom-center
  grip.addEventListener('dblclick', (e) => {
    e.stopPropagation()
    safariNavCustomPos = false
    const centered = getCenteredSafariPosition()
    applySafariPosition(centered.x, centered.y, false)
    scheduleSafariAutoHide()
  })

  // Pause 10s auto-hide while hovering or focused inside the bar
  nav.addEventListener('mouseenter', () => {
    safariNavHovered = true
    if (safariNavIdleTimer) {
      clearTimeout(safariNavIdleTimer)
      safariNavIdleTimer = null
    }
  })

  nav.addEventListener('mouseleave', () => {
    safariNavHovered = false
    scheduleSafariAutoHide()
  })

  nav.addEventListener('focusin', () => {
    if (safariNavIdleTimer) {
      clearTimeout(safariNavIdleTimer)
      safariNavIdleTimer = null
    }
  })

  nav.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!safariNavShadow.activeElement) scheduleSafariAutoHide()
    }, 0)
  })

  btnBack.addEventListener('click', (e) => {
    if (suppressNextClick) {
      e.preventDefault()
      return
    }
    scheduleSafariAutoHide()
    ipcRenderer.send('nav-go-back')
  })

  btnForward.addEventListener('click', (e) => {
    if (suppressNextClick) {
      e.preventDefault()
      return
    }
    scheduleSafariAutoHide()
    ipcRenderer.send('nav-go-forward')
  })

  btnReload.addEventListener('click', (e) => {
    if (suppressNextClick) {
      e.preventDefault()
      return
    }
    closeSettingsMenu()
    btnReload.classList.remove('spinning')
    void btnReload.offsetWidth
    btnReload.classList.add('spinning')
    scheduleSafariAutoHide()
    ipcRenderer.send('nav-reload')
  })

  btnSettings.addEventListener('click', (e) => {
    if (suppressNextClick) {
      e.preventDefault()
      return
    }
    e.stopPropagation()
    if (safariSettingsOpen) {
      closeSettingsMenu()
    } else {
      openSettingsMenu()
    }
  })

  settingsMenu.addEventListener('pointerdown', (e) => {
    e.stopPropagation()
  })

  if (langToggleBtn) {
    langToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      setLangSubmenuExpanded(!langSubmenuExpanded)
    })
  }

  if (changeAcademyBtn) {
    changeAcademyBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      closeSettingsMenu()
      ipcRenderer.send('switch-academy')
    })
  }

  settingsMenu.addEventListener('click', (e) => {
    e.stopPropagation()
    const option = e.target.closest('.lang-option')
    if (!option) return
    const selectedCode = option.getAttribute('data-lang')
    if (selectedCode) {
      ipcRenderer.send('set-app-locale', selectedCode)
    }
    closeSettingsMenu()
  })

  window.addEventListener('pointerdown', (e) => {
    if (!safariSettingsOpen) return
    const path = typeof e.composedPath === 'function' ? e.composedPath() : []
    if (!path.includes(safariNavHost)) {
      closeSettingsMenu()
    }
  })

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && safariSettingsOpen) {
      closeSettingsMenu()
    }
  })

  return safariNavHost
}

function applyLocaleToOverlays (newLocale) {
  if (!newLocale) return
  localeData = { ...newLocale }
  if (typeof newLocale.cursorCss === 'string' && newLocale.cursorCss) {
    customCursorCss = newLocale.cursorCss
    const updateShadowCursor = (shadow, scope) => {
      if (!shadow) return
      let el = shadow.getElementById('tutor-cursor-style')
      if (!el) {
        el = document.createElement('style')
        el.id = 'tutor-cursor-style'
        shadow.appendChild(el)
      }
      el.textContent = customCursorCss.replace(/html,\s*body/g, scope)
    }
    updateShadowCursor(safariNavShadow, ':host, .safari-pill, .safari-settings-menu')
    updateShadowCursor(islandShadow, ':host, .island-pill')
    updateShadowCursor(updateModalShadow, ':host, .modal-card, .modal-backdrop')
  }
  const isRtl = (newLocale.dir || 'rtl') === 'rtl'

  // 1. Update Safari floating bar & settings menu
  if (safariNavShadow) {
    const nav = safariNavShadow.getElementById('safari-pill')
    const menu = safariNavShadow.getElementById('safari-settings-menu')
    const titleEl = safariNavShadow.getElementById('settings-lang-title')
    const btnBack = safariNavShadow.getElementById('nav-back')
    const btnForward = safariNavShadow.getElementById('nav-forward')
    const btnReload = safariNavShadow.getElementById('nav-reload')
    const btnSettings = safariNavShadow.getElementById('nav-settings')

    if (nav) {
      nav.setAttribute('dir', newLocale.dir || 'rtl')
      nav.setAttribute('aria-label', newLocale.navBarLabel || 'Navigation bar')
    }
    if (menu) {
      menu.setAttribute('dir', newLocale.dir || 'rtl')
      const activeCode = (newLocale.lang || 'ar').toLowerCase()
      menu.querySelectorAll('.lang-option').forEach((btn) => {
        const isActive = btn.getAttribute('data-lang') === activeCode
        btn.classList.toggle('active', isActive)
        btn.setAttribute('aria-checked', isActive ? 'true' : 'false')
      })
    }
    if (titleEl) titleEl.textContent = newLocale.settingsLanguageLabel || 'اللغة'
    const changeAcademyLabel = safariNavShadow.getElementById('settings-change-academy-label')
    if (changeAcademyLabel) {
      changeAcademyLabel.textContent = newLocale.settingsChangeAcademy || 'تغيير الأكاديمية'
    }
    const activeFlagEl = safariNavShadow.getElementById('settings-active-flag')
    if (activeFlagEl) {
      const code = (newLocale.lang || 'ar').toLowerCase()
      if (languageFlags[code]) {
        activeFlagEl.src = languageFlags[code]
        activeFlagEl.style.display = 'block'
      } else {
        activeFlagEl.style.display = 'none'
      }
    }

    const backSvg = isRtl
      ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8.25 4.5 7.5 7.5-7.5 7.5"/></svg>'
      : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.75 19.5 8.25 12l7.5-7.5"/></svg>'
    const forwardSvg = isRtl
      ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.75 19.5 8.25 12l7.5-7.5"/></svg>'
      : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8.25 4.5 7.5 7.5-7.5 7.5"/></svg>'

    if (btnBack) {
      btnBack.innerHTML = backSvg
      btnBack.title = newLocale.navBack || 'Back'
      btnBack.setAttribute('aria-label', newLocale.navBack || 'Back')
    }
    if (btnForward) {
      btnForward.innerHTML = forwardSvg
      btnForward.title = newLocale.navForward || 'Forward'
      btnForward.setAttribute('aria-label', newLocale.navForward || 'Forward')
    }
    if (btnReload) {
      btnReload.title = newLocale.navReload || 'Reload page'
      btnReload.setAttribute('aria-label', newLocale.navReload || 'Reload page')
    }
    if (btnSettings) {
      btnSettings.title = newLocale.navSettings || 'Settings'
      btnSettings.setAttribute('aria-label', newLocale.navSettings || 'Settings')
    }
  }

  // 2. Update in-app Dynamic Island direction & accessible labels
  if (islandShadow) {
    const islandPill = islandShadow.getElementById('island-pill')
    const islandClose = islandShadow.getElementById('island-close')
    if (islandPill) islandPill.setAttribute('dir', newLocale.dir || 'rtl')
    if (islandPopover) islandPopover.setAttribute('aria-label', newLocale.notificationsRegion || 'Notifications')
    if (islandClose) islandClose.setAttribute('aria-label', newLocale.closeNotification || 'Close notification')
  }

  // 3. Update Auto-Update modal if already created
  if (updateModalShadow) {
    const card = updateModalShadow.querySelector('.modal-card')
    const titleEl = updateModalShadow.getElementById('update-title')
    const btnDownload = updateModalShadow.getElementById('btn-update-download')
    const btnLater = updateModalShadow.getElementById('btn-update-later')
    if (card) card.setAttribute('dir', newLocale.dir || 'rtl')
    if (titleEl && (!btnDownload || btnDownload.dataset.state !== 'ready')) {
      titleEl.innerText = newLocale.updateAvailableTitle || titleEl.innerText
    }
    if (btnDownload && btnDownload.dataset.state !== 'ready') {
      btnDownload.innerText = newLocale.updateDownloadBtn || btnDownload.innerText
    }
    if (btnLater) btnLater.innerText = newLocale.updateLaterBtn || btnLater.innerText
  }
}

ipcRenderer.on('locale-changed', (event, newLocale) => {
  applyLocaleToOverlays(newLocale)
})

ipcRenderer.on('academy-changed', (event, academy) => {
  savedAcademyData = academy || null
  if (safariNavShadow && typeof safariNavShadow._syncAcademyCard === 'function') {
    safariNavShadow._syncAcademyCard(savedAcademyData)
  }
})

function updateSafariNavButtons (state) {
  if (!safariNavShadow || !state) return
  const btnBack = safariNavShadow.getElementById('nav-back')
  const btnForward = safariNavShadow.getElementById('nav-forward')
  if (btnBack) btnBack.disabled = !state.canGoBack
  if (btnForward) btnForward.disabled = !state.canGoForward
}

function mountSafariNavBar (resetToCenter = false) {
  if (isOfflinePage || isIdentifyPage || window.location.href.includes('offline.html') || window.location.href.includes('identify.html')) return
  const host = createSafariNavBar()
  if (!host) return
  const root = document.body || document.documentElement
  const isFreshMount = !host.isConnected
  if (root && isFreshMount) {
    root.appendChild(host)
  }
  try {
    const initialState = ipcRenderer.sendSync('get-nav-state')
    updateSafariNavButtons(initialState)
  } catch (e) {}
  requestAnimationFrame(() => {
    showSafariNavBar(resetToCenter, isFreshMount)
  })
}

// Gently reveal the bar for 10s if hidden and user touches the bottom edge of the window
window.addEventListener('mousemove', (e) => {
  if (safariNavHidden && safariNavShadow && e.clientY >= window.innerHeight - 6) {
    showSafariNavBar(false, false)
  }
}, { passive: true })

ipcRenderer.on('nav-state-changed', (event, state) => {
  updateSafariNavButtons(state)
})

window.addEventListener('resize', () => {
  if (!safariNavShadow) return
  if (safariNavCustomPos) {
    applySafariPosition(safariNavPos.x, safariNavPos.y, false)
  } else {
    const centered = getCenteredSafariPosition()
    applySafariPosition(centered.x, centered.y, false)
  }
})

window.addEventListener('DOMContentLoaded', () => {
  mountSafariNavBar(true)
})

window.addEventListener('load', () => {
  mountSafariNavBar(true)
})
