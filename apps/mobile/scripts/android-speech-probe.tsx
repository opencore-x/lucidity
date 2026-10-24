/** Local, manually launched diagnostic entry. Never imported by the app's production entry. */
import React, { useState } from 'react';
import { registerRootComponent } from 'expo';
import { Button, ScrollView, Text, View, PermissionsAndroid } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as SplashScreen from 'expo-splash-screen';
import { KokoroProvider } from '../lib/voice/tts/KokoroProvider';
import { kokoroBridge } from '../lib/voice/tts/kokoroBridge';
import { useEnvStore } from '../stores/envStore';
import { refreshAndroidVoiceModels } from '../lib/voice/androidVoiceModels';
import { VoiceSettingsSection } from '../components/native/VoiceSettingsSection.android';
import native from '../modules/parakeet-stt-android';
import { useColorScheme } from '../hooks/useColorScheme';
import { SURFACES } from '../lib/androidTheme';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
function wav(wave: Float32Array) {
  const data = new Uint8Array(44 + wave.length * 2);
  const v = new DataView(data.buffer);
  const str = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) data[at + i] = text.charCodeAt(i);
  };
  str(0, 'RIFF');
  v.setUint32(4, data.length - 8, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 24000, true);
  v.setUint32(28, 48000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, wave.length * 2, true);
  for (let i = 0; i < wave.length; i++)
    v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, wave[i]!)) * 32767), true);
  return data;
}
function App() {
  const { colorScheme } = useColorScheme();
  const surface = SURFACES[colorScheme === 'dark' ? 'dark' : 'light'];
  React.useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  const [status, setStatus] = useState(
    'Download models below, then run the installed-model checks.'
  );
  const [busy, setBusy] = useState(false);
  async function run(kokoroOnly = false) {
    setBusy(true);
    setStatus('Checking installed models…');
    const checks: object[] = [];
    const report = (name: string, details: object = {}) => {
      checks.push({ name, ...details });
      setStatus(`${checks.length} checks complete: ${name}`);
    };
    try {
      if (!native) throw new Error('Install an updated Android build to use on-device speech.');
      if (!kokoroOnly && !(await native.isInstalled())) throw new Error('Download Parakeet first.');
      await native.kokoroFiles();
      await refreshAndroidVoiceModels();
      if (!kokoroOnly) {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO
        );
        if (granted !== PermissionsAndroid.RESULTS.GRANTED)
          throw new Error('Microphone permission required.');
        await native.prepare();
        report('parakeet-loaded');
        const events: object[] = [];
        const subscriptions = [
          native.addListener('onFinal', (e) => events.push(e)),
          native.addListener('onError', (e) => events.push(e)),
        ];
        try {
          await native.start(9001, 4000);
          await delay(250);
          await native.abort();
          await delay(100);
          if (native.isRecording || events.length)
            throw new Error('Abort did not release microphone / suppress events');
          report('microphone-abort');
          await native.start(9002, 4000);
          await delay(250);
          const text = await native.stop();
          await delay(100);
          if (native.isRecording || events.length !== 1)
            throw new Error('Stop did not release microphone / emit exactly once');
          report('microphone-stop', { text, events });
        } finally {
          subscriptions.forEach((s) => s.remove());
          await native.dispose();
        }
      }
      useEnvStore.getState().setAndroidKokoroEnabled(true);
      const began = Date.now();
      while (!kokoroBridge.getStatus().isReady) {
        const error = kokoroBridge.getStatus().error;
        if (error) throw new Error(error);
        if (Date.now() - began > 120000) throw new Error('Kokoro load timed out');
        await delay(250);
      }
      report('kokoro-loaded', { ms: Date.now() - began });
      const handle = kokoroBridge.getHandle()!;
      for (let pass = 1; pass <= 2; pass++) {
        const began = Date.now();
        const wave = await handle.forward('Hello. Your Android voice is ready.', 1);
        const elapsedMs = Date.now() - began;
        let sum = 0,
          peak = 0;
        for (const sample of wave) {
          if (!Number.isFinite(sample)) throw new Error('Nonfinite audio');
          sum += sample * sample;
          peak = Math.max(peak, Math.abs(sample));
        }
        const rms = Math.sqrt(sum / wave.length);
        if (wave.length < 2400 || rms < 0.001) throw new Error('Empty or silent Kokoro audio');
        new File(Paths.document, `android-kokoro-${pass}.wav`).write(wav(wave));
        const play = handle.play(wave);
        if (pass === 1) {
          await delay(200);
          handle.stopPlayback();
        }
        await play;
        report(`kokoro-${pass}`, {
          elapsedMs,
          samples: wave.length,
          sampleRate: 24000,
          rms,
          peak,
        });
      }
      const result = { passed: true, checks };
      new File(Paths.document, 'android-speech-report.json').write(JSON.stringify(result, null, 2));
      setStatus(
        kokoroOnly
          ? 'PASS: Kokoro synthesis and stop/replay.'
          : 'PASS: microphone abort/stop and Kokoro synthesis/playback.'
      );
      console.log('[AndroidSpeechProbe]', JSON.stringify(result));
    } catch (error) {
      const result = { passed: false, checks, error: String(error) };
      new File(Paths.document, 'android-speech-report.json').write(JSON.stringify(result, null, 2));
      setStatus(JSON.stringify(result, null, 2));
      console.error('[AndroidSpeechProbe]', JSON.stringify(result));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ flex: 1, paddingTop: 48, backgroundColor: surface.background }}>
      <KokoroProvider />
      <ScrollView>
        <Text style={{ fontSize: 24, paddingHorizontal: 24, color: surface.foreground }}>
          Android voice checks
        </Text>
        <Button
          title={busy ? 'Running…' : 'Run installed-model checks'}
          disabled={busy}
          onPress={() => void run()}
        />
        <Button title="Run Kokoro checks" disabled={busy} onPress={() => void run(true)} />
        <Text selectable style={{ padding: 16, color: surface.foreground }}>
          {status}
        </Text>
        <VoiceSettingsSection accent="#6366f1" />
      </ScrollView>
    </View>
  );
}
registerRootComponent(App);
