# My Equal for Android

The same pages as the web app (it opens the live site in a web view, through Capacitor), plus what a web page cannot do:

| What | Where |
|---|---|
| Google sign-in with the phone's account picker | `EqualPlugin.googleSignIn` |
| The phone's call log, matched to people on the phone and never sent anywhere | `EqualPlugin.callLog`, `web/lib/phonecalls.ts` |
| Reminders the phone shows by itself, even when the app is closed | `@capacitor/local-notifications`, `web/lib/local-alerts.ts` |
| Messages while the app is closed | Firebase Cloud Messaging, `web/lib/fcm.ts` |
| Equal's language model on the phone | `OnDeviceModel.java`, `web/app/native.ts` |

The web side of every native call is `web/app/native.ts`; the native side is `android/app/src/main/java/com/agentsbakery/myequal/`.

## The model on the phone

When private chats are on and the person lets Equal read them on the device, the phone runs the model itself. Nothing it reads leaves the phone.

1. **Gemini Nano**, where Android has it (AICore, on recent Pixel, Samsung and other flagship phones), through ML Kit's Prompt API. Android downloads and updates it; the app fetches nothing.
2. Otherwise **Qwen2.5 Instruct** (Apache 2.0), run on the CPU by MediaPipe's LLM Inference. It needs about 4 GB of memory in the phone, and is 1.6 GB (Qwen2.5 1.5B); the 0.5B model found none of the plans on the benchmark, so it is not offered. It is downloaded once, by Android's download manager, **over Wi-Fi only**, from a fixed revision on Hugging Face into the app's private storage, and used only after its SHA-256 matches the one in `OnDeviceModel.java`.

Neither engine can be held to a JSON schema, so the prompt asks for JSON in words and `firstJson` takes the first whole object from the reply. A chat too long for the small model's 1,280-token window is skipped, not cut.

The app needs Android 8.0 or later and a 64-bit phone (the model's native code is only packaged for `arm64-v8a`, and `x86_64` for the emulator).

## Build

Needs JDK 21 and the Android SDK (platform 36). From `mobile/`:

```bash
npm ci
npx cap sync android                         # EQUAL_URL=<site> to point at another server, EQUAL_DEBUG=1 for a debuggable web view
cd android && ./gradlew assembleDebug        # app/build/outputs/apk/debug/app-debug.apk
```

`android/app/google-services.json` (Firebase) is not in git; download it from the Firebase console for project `my-equal-ab`.

## Tests

With an emulator or phone attached, and a build made with `EQUAL_DEBUG=1`:

```bash
node tests/emulator-test.mjs                                   # sign-in button, call log, reminders
SSH_KEY=~/.ssh/my-equal-gcp node tests/push-test.mjs           # Firebase push with the app closed
cd ../web && node eval/local-bench.mjs --phone qwen2.5-0.5b qwen2.5-1.5b   # the phone's model on the reading cases
```
