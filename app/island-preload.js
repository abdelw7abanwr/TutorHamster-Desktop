const { contextBridge, ipcRenderer } = require('electron')

const localeData = ipcRenderer.sendSync('get-splash-locale') || {}

contextBridge.exposeInMainWorld('islandAPI', {
  locale: localeData,
  onShow: (callback) => {
    ipcRenderer.on('island-show', (event, payload) => callback(payload))
  },
  onLocaleChanged: (callback) => {
    ipcRenderer.on('locale-changed', (event, newLocale) => callback(newLocale))
  },
  notifyHidden: () => {
    ipcRenderer.send('island-window-hidden')
  },
  notifyClicked: (url) => {
    ipcRenderer.send('island-window-clicked', url || '')
  }
})
