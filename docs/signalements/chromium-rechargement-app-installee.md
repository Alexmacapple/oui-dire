# Signalement à Chromium : app installée rechargée par l'économiseur d'énergie

Brouillon prêt à déposer sur <https://issues.chromium.org/issues/new> (compte Google requis), pour la piste 3 de [#28](https://github.com/Alexmacapple/oui-dire/issues/28). Le texte est en anglais, langue du suivi de Chromium. Avant de le déposer, rejouer l'essai sur la version stable de Chrome du moment et sur un vrai téléphone si possible, puis remplacer les versions ci-dessous. Joindre la capture `docs/preuves/ticket-economiseur-android-app-interrompue.png` et l'extrait de logcat.

Composant suggéré : `Mobile > WebApps` (sinon `UI > Browser > WebAppInstalls`).

---

**Title:** Installed web app (WebappActivity) is reloaded when Battery Saver toggles, killing an active getUserMedia recording; a regular tab survives

**Chrome version:** 133.0.6943.137 (Android 16, API 36, Pixel 7 emulator, no Google account). Not reproduced yet on Chrome 149 because the shortcut install did not complete without Google services.

**Steps to reproduce:**

1. Open <https://alexmacapple.github.io/oui-dire/> in Chrome for Android and add it to the home screen (pinned shortcut, `display: standalone`, opens in `WebappActivity`).
2. Launch it from the home screen icon and start an audio recording (the page holds a `getUserMedia` stream and an `AudioWorklet`).
3. Enable Battery Saver: `adb shell dumpsys battery unplug`, then `adb shell settings put global low_power 1` (or from Quick Settings).

**Expected:** the page keeps running, as it does in a regular Chrome tab under the same steps.

**Actual:** the page is destroyed and reloaded. `performance.timeOrigin` changes and the navigation type becomes `reload`. The renderer process is replaced (pid 18131 then 18217) while the browser process survives. The recording stops. Disabling Battery Saver reloads the page a second time. A regular tab opened next to it keeps its `timeOrigin` and is not reloaded. Reproduced 3 times out of 3. `prefers-color-scheme` stays `light` in the page throughout.

**Logcat at the moment Battery Saver is enabled:**

```
I ActivityThread: Schedule relaunch activity: org.chromium.chrome.browser.webapps.WebappActivity
I TabReparentingController: #prepareTabsForReparenting, num tabs awaiting reparenting: 1
I cr_MultiInstance: Tracing recreate().
E cr_ReparentingTask: WebContents was null when detaching a tab for reparenting.
I ActivityManager: Killing 18131:com.android.chrome:sandboxed_process0:...:13 (adj 0): isolated not needed
```

**Analysis:** Battery Saver changes the UI mode (night mode on Pixel). `ChromeBaseAppCompatActivity.onNightModeStateChanged` calls `recreate()`. For a tabbed activity the live tab is reparented to the new activity; for `WebappActivity` the reparenting fails (`WebContents was null`), so the tab is destroyed and reloaded. Nothing in the web manifest or in CSS `color-scheme` seems to prevent this recreation.

**Impact:** any installed web app doing long-running work (audio recording, calls, uploads) is interrupted when Battery Saver turns on by itself at a battery threshold, and the recording only resumes when the user notices and acts.

**Not verified:** WebAPK installs (with Google Play services), recent stable Chrome, real devices from other manufacturers.
