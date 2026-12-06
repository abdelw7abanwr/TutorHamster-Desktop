// Modules to control application life and create native browser window
const { app, BrowserWindow, Menu, Tray, screen, ipcMain, session, shell, nativeImage, net } = require('electron')
const { autoUpdater } = require('electron-updater')
const path = require('node:path')
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')

// Allow audio notification sound to play immediately on launch without user gesture
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

// Set Windows AppUserModelId immediately at module load time so taskbar pinning & icon binding works
app.name = 'TutorHamster'
if (process.platform === 'win32') {
  app.setAppUserModelId('com.tutorhamster.desktop')
}

const localesModulePath = fs.existsSync(path.join(__dirname, '..', 'locales'))
  ? path.join(__dirname, '..', 'locales')
  : path.join(__dirname, 'locales')
const { getLocale, SUPPORTED_LOCALES } = require(localesModulePath)

// Persistent user settings (saved in app userData/settings.json)
const DEFAULT_API_BASE_URL = 'https://www.api.tutorhamster.com/api/v1'
let savedLocaleOverride = null
let savedAcademy = null

function getIdentifyApiUrl () {
  const configured = (process.env.DESKTOP_IDENTIFY_API_URL || process.env.API_URL || DEFAULT_API_BASE_URL).trim().replace(/\/+$/, '')
  if (/\/desktop-identify$/i.test(configured)) {
    return configured
  }
  if (/\/auth$/i.test(configured)) {
    return `${configured}/desktop-identify`
  }
  return `${configured}/auth/desktop-identify`
}

function getSettingsFilePath () {
  return path.join(app.getPath('userData'), 'settings.json')
}

function readSettingsFile () {
  try {
    const file = getSettingsFilePath()
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf8')) || {}
    }
  } catch (e) {}
  return {}
}

function writeSettingsFile (data) {
  try {
    const file = getSettingsFilePath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')
    return true
  } catch (e) {
    return false
  }
}

function normalizeAcademyUrl (domain) {
  if (!domain || typeof domain !== 'string') return null
  const trimmed = domain.trim()
  if (!trimmed) return null
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed.replace(/^\/+/, '')}`
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (!parsed.hostname) return null
    return parsed.toString()
  } catch (e) {
    return null
  }
}

function getSavedAcademyUrl () {
  if (!savedAcademy || !savedAcademy.domain) return null
  return normalizeAcademyUrl(savedAcademy.domain)
}

function loadUserSettings () {
  const parsed = readSettingsFile()
  if (parsed && typeof parsed.locale === 'string' && SUPPORTED_LOCALES.includes(parsed.locale)) {
    savedLocaleOverride = parsed.locale
  }
  if (parsed && parsed.academy && typeof parsed.academy === 'object' && typeof parsed.academy.domain === 'string') {
    const normalizedUrl = normalizeAcademyUrl(parsed.academy.domain)
    if (normalizedUrl) {
      savedAcademy = {
        academy_name: String(parsed.academy.academy_name || '').trim(),
        academy_logo_url: typeof parsed.academy.academy_logo_url === 'string' ? parsed.academy.academy_logo_url.trim() : '',
        domain: String(parsed.academy.domain || '').trim(),
        url: normalizedUrl,
        role: String(parsed.academy.role || '').trim(),
        account_uid: String(parsed.academy.account_uid || '').trim(),
        tenant_uid: String(parsed.academy.tenant_uid || '').trim(),
        first_name: String(parsed.academy.first_name || '').trim(),
        greeting: String(parsed.academy.greeting || '').trim()
      }
      lastRemoteUrl = normalizedUrl
    }
  }
}

function saveUserLocale (localeCode) {
  if (!SUPPORTED_LOCALES.includes(localeCode)) return false
  savedLocaleOverride = localeCode
  const existing = readSettingsFile()
  existing.locale = localeCode
  writeSettingsFile(existing)
  return true
}

function getAppWindowTitle () {
  return (savedAcademy && savedAcademy.academy_name) ? savedAcademy.academy_name : 'TutorHamster'
}

function syncMainWindowTitle () {
  const title = getAppWindowTitle()
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.setTitle(title)
    } catch (e) {}
  }
  if (tray && !tray.isDestroyed()) {
    try {
      tray.setToolTip(title)
    } catch (e) {}
  }
}

function saveAcademySelection (match) {
  if (!match || typeof match !== 'object' || typeof match.domain !== 'string') return null
  const normalizedUrl = normalizeAcademyUrl(match.domain)
  if (!normalizedUrl) return null

  const academyObj = {
    academy_name: String(match.academy_name || match.domain).trim(),
    academy_logo_url: typeof match.academy_logo_url === 'string' ? match.academy_logo_url.trim() : '',
    domain: String(match.domain).trim(),
    url: normalizedUrl,
    role: String(match.role || '').trim(),
    account_uid: String(match.account_uid || '').trim(),
    tenant_uid: String(match.tenant_uid || '').trim(),
    first_name: String(match.first_name || '').trim(),
    greeting: String(match.greeting || '').trim()
  }

  savedAcademy = academyObj
  lastRemoteUrl = normalizedUrl

  const existing = readSettingsFile()
  existing.academy = academyObj
  writeSettingsFile(existing)

  syncMainWindowTitle()

  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('academy-changed', savedAcademy)
    } catch (e) {}
  }

  return savedAcademy
}

function getActiveLocaleData () {
  const code = savedLocaleOverride || app.getLocale() || 'en'
  return getLocale(code)
}

// Load environment variables from root .env or app .env
const rootEnv = path.join(__dirname, '..', '.env')
const localEnv = path.join(__dirname, '.env')
const envPath = fs.existsSync(rootEnv) ? rootEnv : localEnv

if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(envPath)
  } catch (err) {
    console.error('Failed to load .env file:', err)
  }
}

// Icon paths & NativeImage (guarantees correct Win32 taskbar rendering even inside asar)
const iconsDir = path.join(__dirname, '..', 'assets', 'icons')
const unpackedIconsDir = iconsDir.replace('app.asar', 'app.asar.unpacked')
const resolvedIconsDir = fs.existsSync(unpackedIconsDir) ? unpackedIconsDir : iconsDir

const appIconIco = path.join(resolvedIconsDir, 'icon.ico')
const appIconPng = path.join(resolvedIconsDir, 'logo-v1-drop-rounded.png')
const appIconPath = (process.platform === 'win32' && fs.existsSync(appIconIco)) ? appIconIco : appIconPng
const appIcon = nativeImage.createFromPath(appIconPng) // 512x512 high-res image with full alpha transparency

// Load local soft water-drop WAV sound file as a Data URI so it works on any HTTPS origin & inside ASAR
function loadWaterDropSoundDataUri () {
  const candidates = [
    path.join(__dirname, '..', 'assets', 'sounds', 'water-drop.wav'),
    path.join(__dirname, '..', 'assets', 'sounds', 'water-drop.wav').replace('app.asar', 'app.asar.unpacked')
  ]
  for (const soundPath of candidates) {
    try {
      if (fs.existsSync(soundPath)) {
        return 'data:audio/wav;base64,' + fs.readFileSync(soundPath).toString('base64')
      }
    } catch (e) {}
  }
  return ''
}
const waterDropSoundDataUri = loadWaterDropSoundDataUri()

// Load language flag images from assets/flags as Data URIs
function loadLanguageFlags () {
  const flags = {}
  const flagsDir = path.join(__dirname, '..', 'assets', 'flags')
  const mimeByExt = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp' }
  try {
    if (!fs.existsSync(flagsDir)) return flags
    for (const file of fs.readdirSync(flagsDir)) {
      const ext = path.extname(file).toLowerCase()
      const mime = mimeByExt[ext]
      if (!mime) continue
      const code = path.basename(file, ext).toLowerCase()
      flags[code] = `data:${mime};base64,` + fs.readFileSync(path.join(flagsDir, file)).toString('base64')
    }
  } catch (e) {}
  return flags
}
const languageFlags = loadLanguageFlags()

// Build animated custom cursor stylesheet from converted assets/cursors PNG frames
// Uses CSS custom properties animated via @keyframes on html (steps(1, end)) so
// full .ani animations run smoothly without overriding any page element's own CSS animations.
function buildAnimatedCursorCss () {
  const FALLBACKS = {
    default: 'auto',
    pointer: 'pointer',
    text: 'text',
    wait: 'wait',
    progress: 'progress',
    notAllowed: 'not-allowed',
    move: 'move',
    help: 'help',
    crosshair: 'crosshair',
    ewResize: 'ew-resize',
    nsResize: 'ns-resize',
    nwseResize: 'nwse-resize',
    neswResize: 'nesw-resize'
  }

  try {
    const cursorsDir = path.join(__dirname, '..', 'assets', 'cursors')
    const manifestPath = path.join(cursorsDir, 'manifest.json')
    if (!fs.existsSync(manifestPath)) return { pageCss: '', shadowCss: '' }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    const keyframesBlocks = []
    const rootVarDecls = []
    const rootAnimList = []

    for (const [role, fallback] of Object.entries(FALLBACKS)) {
      const entry = manifest[role]
      if (!entry || !Array.isArray(entry.frames) || entry.frames.length === 0) {
        rootVarDecls.push(`--th-cur-${role}: ${fallback};`)
        continue
      }

      // Encode each unique frame once
      const frameCssValues = entry.frames.map((fr) => {
        const p1 = path.join(cursorsDir, fr.file1x)
        const p2 = path.join(cursorsDir, fr.file2x)
        if (!fs.existsSync(p1)) return fallback
        const u1 = 'data:image/png;base64,' + fs.readFileSync(p1).toString('base64')
        const u2 = fs.existsSync(p2)
          ? 'data:image/png;base64,' + fs.readFileSync(p2).toString('base64')
          : u1
        return `image-set(url("${u1}") 1x, url("${u2}") 2x) ${entry.hx} ${entry.hy}, url("${u1}") ${entry.hx} ${entry.hy}, ${fallback}`
      })

      rootVarDecls.push(`--th-cur-${role}: ${frameCssValues[0]};`)

      if (entry.frames.length > 1 && Array.isArray(entry.steps) && entry.steps.length > 1 && entry.totalMs > 0) {
        const kfLines = entry.steps.map((st) => {
          const val = frameCssValues[st.frame] || frameCssValues[0]
          return `  ${st.pct}% { --th-cur-${role}: ${val}; }`
        })
        kfLines.push(`  100% { --th-cur-${role}: ${frameCssValues[entry.steps[0].frame] || frameCssValues[0]}; }`)
        keyframesBlocks.push(`@keyframes th-cur-${role} {\n${kfLines.join('\n')}\n}`)
        rootAnimList.push(`th-cur-${role} ${entry.totalMs}ms steps(1, end) infinite`)
      }
    }

    const selectorRules = `
      html, body {
        cursor: var(--th-cur-default, auto) !important;
      }
      a, a *,
      button, button *,
      summary, summary *,
      select, select *,
      label[for], label[for] *,
      [role="button"], [role="button"] *,
      [role="link"], [role="link"] *,
      [role="tab"], [role="tab"] *,
      [role="menuitem"], [role="menuitem"] *,
      [role="menuitemradio"], [role="menuitemradio"] *,
      input[type="button"], input[type="submit"], input[type="reset"],
      input[type="checkbox"], input[type="radio"], input[type="file"],
      [onclick], .cursor-pointer,
      [style*="cursor: pointer"], [style*="cursor:pointer"] {
        cursor: var(--th-cur-pointer, pointer) !important;
      }
      input[type="text"], input[type="email"], input[type="password"],
      input[type="search"], input[type="url"], input[type="tel"],
      input[type="number"], textarea, [contenteditable="true"],
      .cursor-text, [style*="cursor: text"], [style*="cursor:text"] {
        cursor: var(--th-cur-text, text) !important;
      }
      [disabled], [disabled] *,
      [aria-disabled="true"], [aria-disabled="true"] *,
      .cursor-not-allowed, [style*="cursor: not-allowed"] {
        cursor: var(--th-cur-notAllowed, not-allowed) !important;
      }
      [draggable="true"], .cursor-move, .cursor-grab, .cursor-grabbing,
      [style*="cursor: move"], [style*="cursor: grab"] {
        cursor: var(--th-cur-move, move) !important;
      }
      .cursor-wait, [style*="cursor: wait"] {
        cursor: var(--th-cur-wait, wait) !important;
      }
      .cursor-progress, [style*="cursor: progress"] {
        cursor: var(--th-cur-progress, progress) !important;
      }
      .cursor-help, [style*="cursor: help"] {
        cursor: var(--th-cur-help, help) !important;
      }
      .cursor-crosshair, [style*="cursor: crosshair"] {
        cursor: var(--th-cur-crosshair, crosshair) !important;
      }
      .cursor-ew-resize, .cursor-col-resize {
        cursor: var(--th-cur-ewResize, ew-resize) !important;
      }
      .cursor-ns-resize, .cursor-row-resize {
        cursor: var(--th-cur-nsResize, ns-resize) !important;
      }
      .cursor-nwse-resize {
        cursor: var(--th-cur-nwseResize, nwse-resize) !important;
      }
      .cursor-nesw-resize {
        cursor: var(--th-cur-neswResize, nesw-resize) !important;
      }
    `

    const pageCss = `
      ${keyframesBlocks.join('\n')}
      html {
        ${rootVarDecls.join('\n        ')}
        ${rootAnimList.length > 0 ? `animation: ${rootAnimList.join(', ')} !important;` : ''}
      }
      ${selectorRules}
    `

    return { pageCss, shadowCss: selectorRules }
  } catch (err) {
    console.error('[Cursors] Failed to build animated cursor CSS:', err.message)
    return { pageCss: '', shadowCss: '' }
  }
}

const animatedCursorBundle = buildAnimatedCursorCss()
const insertedCursorKeys = new WeakMap()

async function applyCustomCursorsToWindow (win) {
  const css = animatedCursorBundle.pageCss
  if (!css || !win || win.isDestroyed()) return
  const wc = win.webContents
  try {
    const prevKey = insertedCursorKeys.get(wc)
    if (prevKey) {
      await wc.removeInsertedCSS(prevKey).catch(() => {})
    }
    const newKey = await wc.insertCSS(css)
    insertedCursorKeys.set(wc, newKey)
  } catch (e) {}
}

// Media permissions, Tray & Dynamic Island notification tracking
let mediaPermissionStatus = 'unknown'
let welcomeNotificationSent = false
let isOffline = false
let isMaintenance = false
let isIdentifyScreen = false
let pendingClearIdentifyHistory = false
let lastRemoteUrl = null
let isQuitting = false
let nextIslandDeliveryId = 1
const pendingIslandNotifications = []
let islandWindow = null
let islandWindowReady = false
const pendingExternalIslandItems = []
let tray = null

function isMainWindowInForeground () {
  return Boolean(
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.isVisible() &&
    !mainWindow.isMinimized() &&
    mainWindow.isFocused() &&
    !isOffline
  )
}

function positionIslandWindow () {
  if (!islandWindow || islandWindow.isDestroyed()) return
  try {
    const primaryDisplay = screen.getPrimaryDisplay()
    const workArea = primaryDisplay.workArea || primaryDisplay.bounds
    const islandWidth = 500
    const x = workArea.x + Math.round((workArea.width - islandWidth) / 2)
    const y = workArea.y + 6
    islandWindow.setPosition(x, y, false)
  } catch (e) {}
}

function ensureIslandWindow () {
  if (islandWindow && !islandWindow.isDestroyed()) return islandWindow

  islandWindowReady = false
  const primaryDisplay = screen.getPrimaryDisplay()
  const workArea = primaryDisplay.workArea || primaryDisplay.bounds
  const islandWidth = 500
  const islandHeight = 124
  const x = workArea.x + Math.round((workArea.width - islandWidth) / 2)
  const y = workArea.y + 6

  islandWindow = new BrowserWindow({
    width: islandWidth,
    height: islandHeight,
    x,
    y,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    focusable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'island-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false
    }
  })

  islandWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  islandWindow.setAlwaysOnTop(true, 'screen-saver')
  islandWindow.loadFile(path.join(__dirname, 'island.html'))

  islandWindow.webContents.on('did-finish-load', () => {
    islandWindowReady = true
    applyCustomCursorsToWindow(islandWindow)
    if (pendingExternalIslandItems.length > 0) {
      const queued = pendingExternalIslandItems.splice(0, pendingExternalIslandItems.length)
      queued.forEach((item) => showExternalDynamicIsland(item))
    }
  })

  islandWindow.on('closed', () => {
    islandWindow = null
    islandWindowReady = false
  })

  return islandWindow
}

function showExternalDynamicIsland (payload) {
  const win = ensureIslandWindow()
  if (!win || win.isDestroyed()) return

  if (!islandWindowReady) {
    pendingExternalIslandItems.push(payload)
    return
  }

  positionIslandWindow()
  win.setAlwaysOnTop(true, 'screen-saver')
  win.showInactive()
  win.webContents.send('island-show', payload)
}

function restoreAndFocusMainWindow (url) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindows()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  if (url) {
    try {
      const baseUrl = getSavedAcademyUrl() || lastRemoteUrl || process.env.APP_URL || 'https://app.tutorhamster.com/'
      const resolvedUrl = new URL(url, baseUrl).toString()
      mainWindow.loadURL(resolvedUrl)
    } catch (e) {}
  }
}

function updateTrayMenu () {
  if (!tray) return
  try {
    const localeData = getActiveLocaleData()
    const contextMenu = Menu.buildFromTemplate([
      {
        label: localeData.trayOpen || 'Open TutorHamster',
        click: () => restoreAndFocusMainWindow()
      },
      { type: 'separator' },
      {
        label: localeData.trayQuit || 'Quit App',
        click: () => {
          isQuitting = true
          app.quit()
        }
      }
    ])
    tray.setContextMenu(contextMenu)
  } catch (e) {}
}

function createTray () {
  if (tray) return
  try {
    const trayIcon = appIcon.isEmpty()
      ? nativeImage.createFromPath(appIconPath)
      : appIcon.resize({ width: 16, height: 16 })

    tray = new Tray(trayIcon)
    tray.setToolTip('TutorHamster')
    updateTrayMenu()
    tray.on('click', () => restoreAndFocusMainWindow())
  } catch (e) {
    console.error('[Tray] Failed to initialize system tray:', e.message)
  }
}

// Smart router: show Dynamic Island INSIDE app if open & focused, OUTSIDE on desktop if minimized/closed/unfocused
function showDynamicIslandNotification (payload, options = {}) {
  if (!payload) return
  const forceExternal = Boolean(options.forceExternal || payload.forceExternal)
  const preferInside = Boolean(options.preferInside)

  if (forceExternal || (!preferInside && !isMainWindowInForeground())) {
    showExternalDynamicIsland(payload)
    return
  }

  const item = {
    ...payload,
    _deliveryId: payload._deliveryId || nextIslandDeliveryId++
  }

  // Always queue first; remove only once renderer acknowledges display
  if (!pendingIslandNotifications.some(p => p._deliveryId === item._deliveryId)) {
    pendingIslandNotifications.push(item)
  }

  flushDynamicIslandNotifications()
}

function flushDynamicIslandNotifications () {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    !mainWindow.isVisible() ||
    isOffline ||
    pendingIslandNotifications.length === 0
  ) {
    return
  }

  // Wait if the main frame is actively navigating so the notification isn't wiped mid-load
  try {
    if (mainWindow.webContents.isLoadingMainFrame()) return
  } catch (e) {}

  pendingIslandNotifications.forEach((item, index) => {
    if (item._inFlight) return
    item._inFlight = true
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !isOffline) {
        try {
          if (mainWindow.webContents.isLoadingMainFrame()) {
            item._inFlight = false
            return
          }
          if (!isMainWindowInForeground() && !item._preferInside) {
            const idx = pendingIslandNotifications.findIndex(p => p._deliveryId === item._deliveryId)
            if (idx !== -1) pendingIslandNotifications.splice(idx, 1)
            showExternalDynamicIsland(item)
            return
          }
          mainWindow.webContents.send('show-dynamic-island', item)
        } catch (e) {
          item._inFlight = false
        }
      } else {
        item._inFlight = false
      }
    }, 450 + index * 350)
  })
}

ipcMain.on('dynamic-island-ready', () => {
  // Reset any unacknowledged items that may have been interrupted by a redirect
  pendingIslandNotifications.forEach(item => { item._inFlight = false })
  flushDynamicIslandNotifications()
})

ipcMain.on('dynamic-island-ack', (event, deliveryId) => {
  const idx = pendingIslandNotifications.findIndex(p => p._deliveryId === deliveryId)
  if (idx !== -1) {
    pendingIslandNotifications.splice(idx, 1)
  }
})

ipcMain.on('island-window-hidden', () => {
  if (islandWindow && !islandWindow.isDestroyed()) {
    islandWindow.hide()
  }
})

ipcMain.on('island-window-clicked', (event, url) => {
  restoreAndFocusMainWindow(url)
})

ipcMain.on('get-water-drop-sound', (event) => {
  event.returnValue = waterDropSoundDataUri
})

ipcMain.on('get-custom-cursor-css', (event) => {
  event.returnValue = animatedCursorBundle.shadowCss
})

ipcMain.on('get-language-flags', (event) => {
  event.returnValue = languageFlags
})

ipcMain.on('should-use-external-island', (event) => {
  event.returnValue = !isMainWindowInForeground()
})

ipcMain.on('show-external-dynamic-island', (event, payload = {}) => {
  showExternalDynamicIsland(payload)
})

// Helper to send localized security warning Dynamic Island (F12 / DevTools attempt)
let lastSecurityWarningAt = 0
function triggerSecurityWarning () {
  const now = Date.now()
  if (now - lastSecurityWarningAt < 1500) return
  lastSecurityWarningAt = now

  const localeData = getActiveLocaleData()

  const payload = {
    type: 'security',
    title: localeData.securityWarningTitle || 'Strict Security Warning!',
    body: localeData.securityWarningBody || 'Attempting to tamper with the app or open developer tools may result in a permanent device ban under strict company policy.',
    duration: 6500,
    immediate: true
  }

  if (isMainWindowInForeground()) {
    try {
      mainWindow.webContents.send('show-dynamic-island', payload)
      return
    } catch (e) {}
  }
  showExternalDynamicIsland(payload)
}

function attachDevToolsGuard (win) {
  if (!win || win.isDestroyed()) return

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const key = (input.key || '').toLowerCase()
    const ctrlOrCmd = Boolean(input.control || input.meta)
    const isF12 = key === 'f12'
    const isDevToolsCombo = ctrlOrCmd && (input.shift || input.alt) && ['i', 'j', 'c'].includes(key)
    const isViewSource = ctrlOrCmd && !input.shift && !input.alt && key === 'u'

    if (isF12 || isDevToolsCombo || isViewSource) {
      event.preventDefault()
      triggerSecurityWarning()
    }
  })

  win.webContents.on('devtools-opened', () => {
    try {
      win.webContents.closeDevTools()
    } catch (e) {}
    triggerSecurityWarning()
  })
}

// Navigation history helpers for floating Safari-style bottom bar
function getNavState () {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return { canGoBack: false, canGoForward: false }
  }
  const wc = mainWindow.webContents
  if (wc.navigationHistory) {
    let canGoBack = wc.navigationHistory.canGoBack()
    if (canGoBack) {
      try {
        const idx = wc.navigationHistory.getActiveIndex()
        const prevEntry = idx > 0 ? wc.navigationHistory.getEntryAtIndex(idx - 1) : null
        if (prevEntry && prevEntry.url && prevEntry.url.includes('identify.html')) {
          canGoBack = false
        }
      } catch (e) {}
    }
    return {
      canGoBack,
      canGoForward: wc.navigationHistory.canGoForward()
    }
  }
  return {
    canGoBack: typeof wc.canGoBack === 'function' ? wc.canGoBack() : false,
    canGoForward: typeof wc.canGoForward === 'function' ? wc.canGoForward() : false
  }
}

function broadcastNavState () {
  if (!mainWindow || mainWindow.isDestroyed()) return
  try {
    mainWindow.webContents.send('nav-state-changed', getNavState())
  } catch (e) {}
}

ipcMain.on('get-nav-state', (event) => {
  event.returnValue = getNavState()
})

ipcMain.on('nav-go-back', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const wc = mainWindow.webContents
  if (wc.navigationHistory && wc.navigationHistory.canGoBack()) {
    try {
      const idx = wc.navigationHistory.getActiveIndex()
      const prevEntry = idx > 0 ? wc.navigationHistory.getEntryAtIndex(idx - 1) : null
      if (prevEntry && prevEntry.url && prevEntry.url.includes('identify.html')) return
    } catch (e) {}
    wc.navigationHistory.goBack()
  } else if (typeof wc.canGoBack === 'function' && wc.canGoBack()) {
    wc.goBack()
  }
})

ipcMain.on('nav-go-forward', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const wc = mainWindow.webContents
  if (wc.navigationHistory && wc.navigationHistory.canGoForward()) {
    wc.navigationHistory.goForward()
  } else if (typeof wc.canGoForward === 'function' && wc.canGoForward()) {
    wc.goForward()
  }
})

ipcMain.on('nav-reload', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.reload()
})

// Helper to send localized Dynamic Island welcome notification once
function sendWelcomeNotification () {
  if (welcomeNotificationSent) return
  welcomeNotificationSent = true

  const localeData = getActiveLocaleData()

  showDynamicIslandNotification({
    type: 'welcome',
    title: localeData.welcomeTitle || 'Welcome to TutorHamster!',
    body: localeData.welcomeBody || 'Wishing you an inspiring and delightful learning journey today.',
    duration: 5500,
    _preferInside: true
  }, { preferInside: true })
}

// Helper to send localized Dynamic Island internet restored notification
function sendInternetRestoredNotification () {
  const localeData = getActiveLocaleData()

  showDynamicIslandNotification({
    type: 'online',
    title: localeData.onlineNotificationTitle || 'Internet Connected!',
    body: localeData.onlineNotificationBody || 'Connection restored successfully. Loading the platform now.',
    duration: 5000,
    _preferInside: true
  }, { preferInside: true })
}

// Handle locale request from splash, main, island, and offline screens
ipcMain.on('get-splash-locale', (event) => {
  const locale = getActiveLocaleData()
  event.returnValue = {
    ...locale,
    appVersion: app.getVersion(),
    academyName: (savedAcademy && savedAcademy.academy_name) ? savedAcademy.academy_name : '',
    academyLogoUrl: (savedAcademy && savedAcademy.academy_logo_url) ? savedAcademy.academy_logo_url : ''
  }
})

// Handle runtime language change from floating Safari settings menu
ipcMain.on('set-app-locale', (event, localeCode) => {
  if (!saveUserLocale(localeCode)) return
  const updatedLocale = {
    ...getActiveLocaleData(),
    appVersion: app.getVersion(),
    academyName: (savedAcademy && savedAcademy.academy_name) ? savedAcademy.academy_name : '',
    academyLogoUrl: (savedAcademy && savedAcademy.academy_logo_url) ? savedAcademy.academy_logo_url : ''
  }

  updateTrayMenu()

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('locale-changed', updatedLocale)
  }
  if (islandWindow && !islandWindow.isDestroyed()) {
    islandWindow.webContents.send('locale-changed', updatedLocale)
  }

  showDynamicIslandNotification({
    type: 'notification',
    title: updatedLocale.languageChangedTitle || 'Language Updated',
    body: updatedLocale.languageChangedBody || '',
    duration: 3800,
    immediate: true,
    _preferInside: true
  }, { preferInside: true })
})

// Handle media permission response from splash screen
ipcMain.on('media-permission-response', (event, status) => {
  mediaPermissionStatus = status
})

ipcMain.on('get-media-permission-status', (event) => {
  event.returnValue = mediaPermissionStatus
})

// Return saved academy metadata (name, logo, domain, role, etc.) for overlays & onboarding
ipcMain.on('get-saved-academy', (event) => {
  event.returnValue = savedAcademy
})

// Phone Identify API (POST /api/v1/auth/desktop-identify) executed in main process to avoid CORS
function callDesktopIdentifyApi (phone, langCode) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(getIdentifyApiUrl())
      const payload = JSON.stringify({ phone: String(phone || '').trim() })
      const acceptLang = SUPPORTED_LOCALES.includes(langCode) ? langCode : 'ar'
      const transport = parsed.protocol === 'http:' ? http : https

      const req = transport.request({
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: parsed.pathname + parsed.search,
        method: 'POST',
        timeout: 15000,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'Accept-Language': acceptLang,
          'User-Agent': 'TutorHamster-Desktop-App'
        }
      }, (res) => {
        let raw = ''
        res.on('data', (chunk) => { raw += chunk })
        res.on('end', () => {
          let body = {}
          try {
            body = raw ? JSON.parse(raw) : {}
          } catch (e) {
            body = {}
          }
          const status = res.statusCode || 0
          if (status >= 200 && status < 300 && Array.isArray(body.matches) && body.matches.length > 0) {
            resolve({ ok: true, status, data: body })
          } else {
            resolve({
              ok: false,
              status,
              code: body.code || (status === 404 ? 'ACCOUNT_NOT_FOUND' : ''),
              message: typeof body.message === 'string' ? body.message : '',
              errors: body.errors || null
            })
          }
        })
      })

      req.on('timeout', () => {
        req.destroy()
        resolve({ ok: false, status: 0, timeout: true, networkError: true })
      })

      req.on('error', (err) => {
        resolve({ ok: false, status: 0, networkError: true, error: err.code || err.message })
      })

      req.write(payload)
      req.end()
    } catch (err) {
      resolve({ ok: false, status: 0, networkError: true, error: err.message })
    }
  })
}

ipcMain.handle('identify-phone', async (event, phone) => {
  const locale = getActiveLocaleData()
  return callDesktopIdentifyApi(phone, locale.lang || 'ar')
})

ipcMain.handle('select-academy', async (event, match) => {
  const saved = saveAcademySelection(match)
  if (!saved || !saved.url) {
    return { ok: false }
  }
  isIdentifyScreen = false
  isOffline = false
  isMaintenance = false
  pendingClearIdentifyHistory = true
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.loadURL(saved.url)
  }
  return { ok: true, academy: saved }
})

// Open the identify screen on demand when user clicks "Change Academy" in Settings
ipcMain.on('switch-academy', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  isIdentifyScreen = true
  isOffline = false
  isMaintenance = false
  mainWindow.loadFile(path.join(__dirname, 'identify.html'))
})

// Return to previously saved academy if user cancels switching academy
ipcMain.on('cancel-switch-academy', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const savedUrl = getSavedAcademyUrl()
  if (!savedUrl) return
  isIdentifyScreen = false
  isOffline = false
  isMaintenance = false
  pendingClearIdentifyHistory = true
  mainWindow.loadURL(savedUrl)
})

// Handle internet restored event from offline screen
ipcMain.on('internet-restored', () => {
  if (isOffline && mainWindow && !mainWindow.isDestroyed()) {
    isOffline = false
    sendInternetRestoredNotification()
    const targetUrl = lastRemoteUrl || getSavedAcademyUrl()
    if (targetUrl) {
      mainWindow.loadURL(targetUrl)
    } else {
      isIdentifyScreen = true
      mainWindow.loadFile(path.join(__dirname, 'identify.html'))
    }
  }
})

// Allow web/backend IPC calls to display notifications inside the Dynamic Island
ipcMain.on('show-desktop-notification', (event, payload = {}) => {
  showDynamicIslandNotification({
    type: payload.type || 'notification',
    title: payload.title || 'TutorHamster',
    body: payload.body || payload.message || '',
    icon: payload.icon || '',
    url: payload.url || '',
    silent: Boolean(payload.silent),
    duration: payload.duration || 5500
  })
})

ipcMain.on('show-dynamic-island', (event, payload = {}) => {
  showDynamicIslandNotification(payload)
})

ipcMain.on('dynamic-island-navigate', (event, url) => {
  if (!url || !mainWindow || mainWindow.isDestroyed()) return
  try {
    const baseUrl = getSavedAcademyUrl() || lastRemoteUrl || process.env.APP_URL || 'https://app.tutorhamster.com/'
    const resolvedUrl = new URL(url, baseUrl).toString()
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
    mainWindow.loadURL(resolvedUrl)
  } catch (e) {}
})

// Handle manual retry connection
ipcMain.on('retry-connection', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    isOffline = false
    isMaintenance = false
    const targetUrl = lastRemoteUrl || getSavedAcademyUrl()
    if (targetUrl) {
      mainWindow.loadURL(targetUrl)
    } else {
      isIdentifyScreen = true
      mainWindow.loadFile(path.join(__dirname, 'identify.html'))
    }
  }
})

// Open Apple-style Maintenance page when server returns 5xx (e.g. 504 Bad Gateway, 502, 503, 500)
function openMaintenanceScreen (httpCode) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  isMaintenance = true
  isOffline = false
  const query = httpCode ? { code: String(httpCode) } : {}
  mainWindow.loadFile(path.join(__dirname, 'maintenance.html'), { query })
}

// Background server health probe called every 10s by maintenance.html (prevents raw 504 flickering)
function probeServerUrl (urlStr) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(urlStr)
      const transport = parsed.protocol === 'http:' ? http : https
      const req = transport.request({
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: parsed.pathname + parsed.search,
        method: 'GET',
        timeout: 5500,
        headers: {
          'User-Agent': 'TutorHamster-Desktop-App',
          'Cache-Control': 'no-cache'
        }
      }, (res) => {
        res.resume()
        resolve({ statusCode: res.statusCode || 0 })
      })

      req.on('timeout', () => {
        req.destroy()
        resolve({ statusCode: 504, timeout: true })
      })

      req.on('error', (err) => {
        resolve({ statusCode: 0, error: err.code || err.message })
      })

      req.end()
    } catch (e) {
      resolve({ statusCode: 0, error: e.message })
    }
  })
}

ipcMain.handle('check-server-health', async () => {
  if (!net.isOnline()) {
    if (mainWindow && !mainWindow.isDestroyed() && !isOffline) {
      isOffline = true
      isMaintenance = false
      mainWindow.loadFile(path.join(__dirname, 'offline.html'))
    }
    return { ok: false, offline: true }
  }

  const targetUrl = lastRemoteUrl || getSavedAcademyUrl()
  if (!targetUrl) {
    isMaintenance = false
    if (mainWindow && !mainWindow.isDestroyed()) {
      isIdentifyScreen = true
      mainWindow.loadFile(path.join(__dirname, 'identify.html'))
    }
    return { ok: false, statusCode: 0 }
  }
  const result = await probeServerUrl(targetUrl)

  if (result.statusCode > 0 && result.statusCode < 500) {
    isMaintenance = false
    isOffline = false
    if (mainWindow && !mainWindow.isDestroyed()) {
      const localeData = getActiveLocaleData()
      showDynamicIslandNotification({
        type: 'online',
        title: localeData.serviceRestoredTitle || 'Service Restored!',
        body: localeData.serviceRestoredBody || 'Connection to the central server has been restored.',
        duration: 5000,
        _preferInside: true
      }, { preferInside: true })
      mainWindow.loadURL(targetUrl)
    }
    return { ok: true, statusCode: result.statusCode }
  }

  return { ok: false, statusCode: result.statusCode || 504 }
})

// Configure electron-updater
autoUpdater.autoDownload = false
autoUpdater.autoInstallOnAppQuit = true

// If GitHub token exists in .env, feed it to autoUpdater for private repo testing
const ghToken = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
if (ghToken) {
  try {
    autoUpdater.setFeedURL({
      provider: 'github',
      owner: 'abdelw7abanwr',
      repo: 'TutorHamster-Desktop',
      token: ghToken
    })
  } catch (e) {}
}

let latestDetectedUpdate = null

autoUpdater.on('update-available', (info) => {
  console.log('[UpdateCheck] Update available via autoUpdater:', info.version)
  latestDetectedUpdate = {
    version: info.version,
    releaseNotes: info.releaseNotes || ''
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-available', latestDetectedUpdate)
  }
})

autoUpdater.on('download-progress', (progressObj) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-download-progress', {
      percent: Math.floor(progressObj.percent)
    })
  }
})

autoUpdater.on('update-downloaded', (info) => {
  console.log('[UpdateCheck] Update downloaded successfully:', info.version)
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-downloaded', {
      version: info.version
    })
  }
})

autoUpdater.on('error', (err) => {
  console.log('[UpdateCheck] autoUpdater status/error:', err.message)
  // Seamless fallback to direct GitHub check so modal ALWAYS shows
  checkGitHubReleasesDirectly()
})

let downloadedUpdatePath = null

function downloadUpdateDirectly (fileUrl, version, assetName) {
  const isMac = process.platform === 'darwin'
  const defaultExt = isMac ? '.dmg' : '.exe'
  const ext = path.extname(assetName || fileUrl) || defaultExt
  const fileName = assetName || `TutorHamster-${version || 'update'}${ext}`
  const tempPath = path.join(app.getPath('temp'), fileName)
  downloadedUpdatePath = tempPath

  function requestWithRedirect (url) {
    const parsed = new URL(url)
    const options = {
      hostname: parsed.hostname,
      path: parsed.pathname + parsed.search,
      headers: { 'User-Agent': 'TutorHamster-Desktop-App' }
    }
    const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
    if (token && parsed.hostname === 'api.github.com') {
      options.headers['Authorization'] = 'Bearer ' + token
    }

    https.get(options, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return requestWithRedirect(res.headers.location)
      }
      if (res.statusCode !== 200) {
        console.error('[DirectDownload] HTTP error:', res.statusCode)
        return
      }

      const total = parseInt(res.headers['content-length'], 10) || 0
      let received = 0
      const fileStream = fs.createWriteStream(tempPath)

      res.on('data', chunk => {
        received += chunk.length
        if (total > 0 && mainWindow && !mainWindow.isDestroyed()) {
          const percent = Math.min(100, Math.floor((received / total) * 100))
          mainWindow.webContents.send('update-download-progress', { percent })
        }
      })

      res.pipe(fileStream)

      fileStream.on('finish', () => {
        fileStream.close(() => {
          console.log('[DirectDownload] Download complete:', tempPath)
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('update-download-progress', { percent: 100 })
            mainWindow.webContents.send('update-downloaded', { version })
          }
        })
      })

      fileStream.on('error', err => {
        fs.unlink(tempPath, () => {})
        console.error('[DirectDownload] File stream error:', err.message)
      })
    }).on('error', err => {
      console.error('[DirectDownload] Network error:', err.message)
    })
  }

  requestWithRedirect(fileUrl)
}

function fallbackDownload (info = {}) {
  const targetTag = (info.version || (latestDetectedUpdate && latestDetectedUpdate.version) || '').replace(/^v/, '')
  const headers = { 'User-Agent': 'TutorHamster-Desktop-App' }
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  if (token) headers['Authorization'] = 'Bearer ' + token

  https.get({
    hostname: 'api.github.com',
    path: '/repos/abdelw7abanwr/TutorHamster-Desktop/releases',
    headers
  }, res => {
    let data = ''
    res.on('data', chunk => { data += chunk })
    res.on('end', () => {
      try {
        const releases = JSON.parse(data)
        if (Array.isArray(releases) && releases.length > 0) {
          const match = releases.find(r => r.tag_name === `v${targetTag}` || r.tag_name === targetTag) || releases[0]
          
          let platformAsset = null
          if (process.platform === 'darwin') {
            // On macOS: prioritize .dmg, then .zip
            platformAsset = match.assets && (
              match.assets.find(a => a.name.endsWith('.dmg')) ||
              match.assets.find(a => a.name.endsWith('.zip') && !a.name.includes('win'))
            )
          } else if (process.platform === 'win32') {
            // On Windows: prioritize .exe
            platformAsset = match.assets && match.assets.find(a => a.name.endsWith('.exe'))
          } else {
            // On Linux: prioritize AppImage or deb
            platformAsset = match.assets && (
              match.assets.find(a => a.name.endsWith('.AppImage')) ||
              match.assets.find(a => a.name.endsWith('.deb'))
            )
          }

          if (platformAsset && platformAsset.browser_download_url) {
            console.log(`[UpdateCheck] Starting direct in-app download for ${process.platform} (${platformAsset.name}) from:`, platformAsset.browser_download_url)
            downloadUpdateDirectly(platformAsset.browser_download_url, match.tag_name, platformAsset.name)
            return
          }
        }
      } catch (e) {}

      if (info.downloadUrl || (latestDetectedUpdate && latestDetectedUpdate.downloadUrl)) {
        shell.openExternal(info.downloadUrl || latestDetectedUpdate.downloadUrl)
      }
    })
  }).on('error', () => {
    if (info.downloadUrl || (latestDetectedUpdate && latestDetectedUpdate.downloadUrl)) {
      shell.openExternal(info.downloadUrl || latestDetectedUpdate.downloadUrl)
    }
  })
}

// Handle download request from renderer UI
ipcMain.on('start-download-update', (event, info = {}) => {
  if (app.isPackaged) {
    try {
      const p = autoUpdater.downloadUpdate()
      if (p && typeof p.catch === 'function') {
        p.catch(err => {
          console.log('[UpdateCheck] autoUpdater.downloadUpdate rejected:', err.message)
          fallbackDownload(info)
        })
      }
    } catch (e) {
      console.log('[UpdateCheck] autoUpdater.downloadUpdate error:', e.message)
      fallbackDownload(info)
    }
  } else {
    fallbackDownload(info)
  }
})

// Handle restart & install request
ipcMain.on('quit-and-install-update', () => {
  isQuitting = true
  if (downloadedUpdatePath && fs.existsSync(downloadedUpdatePath)) {
    console.log('[UpdateCheck] Launching downloaded installer:', downloadedUpdatePath)
    shell.openPath(downloadedUpdatePath)
    setTimeout(() => {
      app.quit()
    }, 500)
    return
  }

  if (app.isPackaged) {
    try {
      autoUpdater.quitAndInstall()
      return
    } catch (e) {}
  }

  app.relaunch()
  app.quit()
})

// Check for updates function (Packaged & Development fallback)
function checkForAppUpdates () {
  console.log(`[UpdateCheck] Checking for latest releases... (Current App Version: v${app.getVersion()})`)
  if (app.isPackaged) {
    try {
      const p = autoUpdater.checkForUpdates()
      if (p && typeof p.catch === 'function') {
        p.catch(err => {
          console.log('[UpdateCheck] autoUpdater promise error:', err.message)
          checkGitHubReleasesDirectly()
        })
      }
    } catch (err) {
      console.log('[UpdateCheck] autoUpdater check error:', err.message)
      checkGitHubReleasesDirectly()
    }
  } else {
    checkGitHubReleasesDirectly()
  }
}

// GitHub Releases direct API check
function checkGitHubReleasesDirectly () {
  const headers = {
    'User-Agent': 'TutorHamster-Desktop-App'
  }
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  if (token) {
    headers['Authorization'] = 'Bearer ' + token
  }

  const options = {
    hostname: 'api.github.com',
    path: '/repos/abdelw7abanwr/TutorHamster-Desktop/releases',
    headers
  }

  https.get(options, (res) => {
    let data = ''
    res.on('data', chunk => { data += chunk })
    res.on('end', () => {
      if (res.statusCode === 200) {
        try {
          const releases = JSON.parse(data)
          if (Array.isArray(releases) && releases.length > 0) {
            // Find the latest non-draft release (or newest release)
            const release = releases.find(r => !r.draft) || releases[0]
            const latestTag = (release.tag_name || '').replace(/^v/, '')
            const currentVersion = app.getVersion()
            console.log(`[UpdateCheck] Latest release on GitHub is: ${release.tag_name} | Current Version: v${currentVersion}`)
            if (latestTag && latestTag !== currentVersion) {
              console.log(`[UpdateCheck] New version found (${release.tag_name})! Prompting in-app modal...`)
              latestDetectedUpdate = {
                version: release.tag_name,
                releaseNotes: release.body || '',
                downloadUrl: release.html_url
              }
              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('update-available', latestDetectedUpdate)
              }
            } else {
              console.log(`[UpdateCheck] App is currently up-to-date (v${currentVersion}).`)
            }
          } else {
            console.log('[UpdateCheck] No published releases found on GitHub yet.')
          }
        } catch (e) {
          console.log('[UpdateCheck] JSON parse error:', e.message)
        }
      } else {
        console.log(`[UpdateCheck] GitHub API responded with status ${res.statusCode}.`)
      }
    })
  }).on('error', (err) => {
    console.log('[UpdateCheck] Network error:', err.message)
  })
}

let mainWindow = null
let splashWindow = null

// Helper to check updates specifically for the splash screen
function checkUpdatesForSplash () {
  const currentVersion = app.getVersion()

  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send('splash-update-status', {
      state: 'checking',
      currentVersion
    })
  }

  const headers = { 'User-Agent': 'TutorHamster-Desktop-App' }
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  if (token) headers['Authorization'] = 'Bearer ' + token

  const options = {
    hostname: 'api.github.com',
    path: '/repos/abdelw7abanwr/TutorHamster-Desktop/releases',
    headers
  }

  https.get(options, (res) => {
    let data = ''
    res.on('data', chunk => { data += chunk })
    res.on('end', () => {
      let isUpToDate = true
      let latestVersion = currentVersion

      if (res.statusCode === 200) {
        try {
          const releases = JSON.parse(data)
          if (Array.isArray(releases) && releases.length > 0) {
            const release = releases.find(r => !r.draft) || releases[0]
            const latestTag = (release.tag_name || '').replace(/^v/, '')
            latestVersion = latestTag
            if (latestTag && latestTag !== currentVersion) {
              isUpToDate = false
              latestDetectedUpdate = {
                version: release.tag_name || latestTag,
                releaseNotes: release.body || '',
                downloadUrl: release.html_url
              }
            }
          }
        } catch (e) {}

        if (splashWindow && !splashWindow.isDestroyed()) {
          splashWindow.webContents.send('splash-update-status', {
            state: isUpToDate ? 'up-to-date' : 'update-available',
            currentVersion,
            latestVersion
          })
        }
      } else {
        // Repository check failed or server busy (non-200 response)
        if (splashWindow && !splashWindow.isDestroyed()) {
          splashWindow.webContents.send('splash-update-status', {
            state: 'failed',
            currentVersion
          })
        }
      }
    })
  }).on('error', () => {
    // Network or server unreachable
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.webContents.send('splash-update-status', {
        state: 'failed',
        currentVersion
      })
    }
  })
}

function createWindows () {
  // 1. Create Splash Window
  splashWindow = new BrowserWindow({
    width: 820,
    height: 510,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    center: true,
    resizable: false,
    show: false,
    skipTaskbar: true,
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, 'splash-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false
    }
  })

  attachDevToolsGuard(splashWindow)
  splashWindow.loadFile(path.join(__dirname, 'splash.html'))

  splashWindow.webContents.on('did-finish-load', () => {
    applyCustomCursorsToWindow(splashWindow)
  })

  splashWindow.once('ready-to-show', () => {
    splashWindow.show()
    checkUpdatesForSplash()
  })

  // 2. Create Main Window in background
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    title: getAppWindowTitle(),
    show: false,
    autoHideMenuBar: true,
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false
    }
  })

  // Keep the window title bar locked to the stored academy name (prevent webpage <title> from overwriting it)
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault()
    syncMainWindowTitle()
  })
  syncMainWindowTitle()

  attachDevToolsGuard(mainWindow)

  // Block default context menu (prevents "Inspect Element")
  mainWindow.webContents.on('context-menu', (event) => {
    event.preventDefault()
  })

  if (process.platform === 'win32') {
    mainWindow.setIcon(appIconPath)
  } else if (!appIcon.isEmpty()) {
    mainWindow.setIcon(appIcon)
  }

  // Remove menu bar
  mainWindow.setMenu(null)
  Menu.setApplicationMenu(null)

  // Load stored academy domain if identified; otherwise open the Phone Identify onboarding screen
  const savedUrl = getSavedAcademyUrl()
  if (savedUrl) {
    isIdentifyScreen = false
    lastRemoteUrl = savedUrl
    mainWindow.loadURL(savedUrl)
  } else {
    isIdentifyScreen = true
    mainWindow.loadFile(path.join(__dirname, 'identify.html'))
  }

  // Toggle Apple loading HUD on page navigation
  mainWindow.webContents.on('did-start-loading', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('toggle-apple-loading', true)
    }
  })

  mainWindow.webContents.on('did-stop-loading', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('toggle-apple-loading', false)
      broadcastNavState()
      const currentURL = mainWindow.webContents.getURL()
      const isLocalStatus = currentURL.includes('offline.html') || currentURL.includes('maintenance.html') || currentURL.includes('identify.html')
      if (mainWindow.isVisible() && !isLocalStatus) {
        sendWelcomeNotification()
        flushDynamicIslandNotifications()
      }
    }
  })

  mainWindow.webContents.on('did-navigate', (event, url, httpResponseCode) => {
    broadcastNavState()
    if (url && /^https?:\/\//i.test(url)) {
      lastRemoteUrl = url
      isIdentifyScreen = false
      if (httpResponseCode >= 500) {
        console.log(`[Maintenance] Server responded with HTTP ${httpResponseCode} for ${url}. Showing maintenance screen.`)
        openMaintenanceScreen(httpResponseCode)
        return
      }
      isMaintenance = false
      isOffline = false
    }
  })

  mainWindow.webContents.on('did-navigate-in-page', () => {
    broadcastNavState()
  })

  // Ensure window.isElectron and custom cursors are applied as soon as DOM is ready
  mainWindow.webContents.on('dom-ready', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.executeJavaScript('window.isElectron = true;').catch(() => {})
      applyCustomCursorsToWindow(mainWindow)
    }
  })

  mainWindow.webContents.on('did-finish-load', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.executeJavaScript('window.isElectron = true;').catch(() => {})
      applyCustomCursorsToWindow(mainWindow)
      mainWindow.webContents.send('toggle-apple-loading', false)
      const currentURL = mainWindow.webContents.getURL()
      const isLocalStatus = currentURL.includes('offline.html') || currentURL.includes('maintenance.html') || currentURL.includes('identify.html')
      if (!isLocalStatus) {
        isOffline = false
        isMaintenance = false
        isIdentifyScreen = false
        if (pendingClearIdentifyHistory) {
          pendingClearIdentifyHistory = false
          try {
            if (mainWindow.webContents.navigationHistory) {
              mainWindow.webContents.navigationHistory.clear()
            }
          } catch (e) {}
          broadcastNavState()
        }
        // Send welcome notification if the main window is already shown
        if (mainWindow.isVisible()) {
          sendWelcomeNotification()
          flushDynamicIslandNotifications()
        }
        // Ensure in-app update popup appears if an update was detected
        if (latestDetectedUpdate) {
          setTimeout(() => {
            if (mainWindow && !mainWindow.isDestroyed() && latestDetectedUpdate) {
              mainWindow.webContents.send('update-available', latestDetectedUpdate)
            }
          }, 1200)
        }
      }
    }
  })

  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('toggle-apple-loading', false)
      // Ignore user abort or subframe cancellation
      if (errorCode === -3 || isMainFrame === false) return
      if (validatedURL && /^https?:\/\//i.test(validatedURL)) {
        lastRemoteUrl = validatedURL
      }
      // Server-side timeout / connection reset / refused while user has internet -> Maintenance screen
      const serverErrorCodes = [-100, -101, -102, -118, -324, -337]
      if (net.isOnline() && serverErrorCodes.includes(errorCode)) {
        if (!isMaintenance) {
          openMaintenanceScreen(504)
        }
        return
      }
      if (!isOffline) {
        isOffline = true
        isMaintenance = false
        mainWindow.loadFile(path.join(__dirname, 'offline.html'))
      }
    }
  })

  // 3. Switch from Splash to Main Window after 5 seconds (5000ms)
  setTimeout(() => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close()
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show()
      mainWindow.focus()
      // Send welcome notification as soon as the main window opens (skip on onboarding screen)
      if (!isIdentifyScreen) {
        sendWelcomeNotification()
      }
      flushDynamicIslandNotifications()
      // Check for updates shortly after main window opens
      setTimeout(() => {
        checkForAppUpdates()
        if (latestDetectedUpdate && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('update-available', latestDetectedUpdate)
        }
      }, 2500)

      // Periodically check for updates every 30 minutes while the app is running
      setInterval(() => {
        checkForAppUpdates()
      }, 30 * 60 * 1000)
    }
  }, 5000)

  // Keep app alive in System Tray when user closes the window so external Dynamic Island notifications still arrive
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault()
      mainWindow.hide()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

app.on('before-quit', () => {
  isQuitting = true
  if (islandWindow && !islandWindow.isDestroyed()) {
    islandWindow.destroy()
  }
})

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
app.whenReady().then(() => {
  // Automatically grant camera and microphone access to the app
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'media' || permission === 'camera' || permission === 'microphone') {
      callback(true)
      return
    }
    callback(true)
  })

  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    if (permission === 'media' || permission === 'camera' || permission === 'microphone') {
      return true
    }
    return true
  })

  loadUserSettings()
  createTray()
  ensureIslandWindow()
  createWindows()

  app.on('activate', function () {
    if (mainWindow && !mainWindow.isDestroyed()) {
      restoreAndFocusMainWindow()
    } else if (BrowserWindow.getAllWindows().length === 0) {
      createWindows()
    }
  })
})

// Keep running in System Tray when hidden; quit cleanly only when explicitly requested
app.on('window-all-closed', function () {
  if (isQuitting && process.platform !== 'darwin') app.quit()
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
