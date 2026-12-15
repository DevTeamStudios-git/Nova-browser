// Preload for Nova's permission bubble (permission-prompt.html). It only shows a
// prompt main sends and returns the user's choice for that prompt's id.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('novaPrompt', {
  onShow: cb => ipcRenderer.on('permission-prompt-show', (_e, prompt) => cb(prompt)),
  answer: (id, choice, value) => ipcRenderer.send('permission-prompt-answer', { id, choice, value }),
  resize: height => ipcRenderer.send('permission-prompt-resize', { height }),
});
