import { NativeModule, requireOptionalNativeModule } from 'expo';
export interface PreparedVideo {
  uri: string;
  thumbnailUri: string;
  duration: number;
  size: number;
}
declare class VideoAttachmentsModule extends NativeModule {
  prepare(uri: string, id: string): Promise<PreparedVideo>;
  progress(id: string): number | Promise<number>;
  cancel(id: string): void;
  play(uri: string): Promise<void>;
}
export default requireOptionalNativeModule<VideoAttachmentsModule>(
  'VideoAttachments',
);
