// BNC Browser: minimal chrome.scripting for the Bitwarden service worker.
// Electron has no chrome.scripting. Bitwarden calls it to inject its autofill scripts before a
// fill and aborts with an error when it is missing. Those scripts are already declared as
// ordinary content scripts in the manifest (see fetch-bitwarden.js), so the calls can succeed
// without doing anything.
(function () {
  if (typeof chrome === 'undefined') return;
  // First run only: show the autofill menu as soon as a login field is focused, not only when the
  // icon is clicked (Bitwarden: Settings > Autofill > Show autofill suggestions on form fields).
  // The flag keeps later changes the user makes in Bitwarden's own settings.
  try {
    const FLAG = 'bnc_autofill_defaults_v2', KEY = 'global_autofillSettingsLocal_inlineMenuVisibility';
    chrome.storage.local.get([FLAG], r => {
      if (r && r[FLAG]) return;
      chrome.storage.local.set({ [KEY]: 2, [FLAG]: true });
    });
  } catch (e) { /* storage not ready: the user can still set it by hand */ }
  if (chrome.scripting) return;
  const done = async inj => [{ frameId: (inj && inj.target && inj.target.frameIds && inj.target.frameIds[0]) || 0, result: undefined }];
  chrome.scripting = {
    ExecutionWorld: { ISOLATED: 'ISOLATED', MAIN: 'MAIN' },
    executeScript: done,
    insertCSS: async () => {},
    removeCSS: async () => {},
    registerContentScripts: async () => {},
    unregisterContentScripts: async () => {},
    getRegisteredContentScripts: async () => [],
  };
})();
