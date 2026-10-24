import { NativeModule, requireOptionalNativeModule } from 'expo';

import { ParakeetSttAndroidModuleEvents } from './ParakeetSttAndroid.types';

declare class ParakeetSttAndroidModule extends NativeModule<ParakeetSttAndroidModuleEvents> {
  readonly isReady: boolean;
  readonly isRecording: boolean;
  kokoroFiles(): Promise<Record<string, string>>;
  installKokoro(): Promise<void>;
  cancelKokoroInstall(): void;
  removeKokoro(): Promise<void>;
  isInstalled(): Promise<boolean>;
  install(): Promise<void>;
  cancelInstall(): void;
  prepare(): Promise<void>;
  start(sessionId: number, pauseMs: number): Promise<void>;
  stop(): Promise<string>;
  abort(): Promise<void>;
  dispose(): Promise<void>;
  remove(): Promise<void>;
}

export default requireOptionalNativeModule<ParakeetSttAndroidModule>('ParakeetSttAndroid');
