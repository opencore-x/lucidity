import type { FileUploadMetadata } from '@lucidity/shared';
export interface ComposerFile extends FileUploadMetadata {
  uri: string;
  computerId: string;
}
export interface ComposerVideo {
  id: string;
  computerId: string;
  uri: string;
  name: string;
  size: number;
  duration: number;
}
export interface AttachmentEcho {
  upload?: ComposerFile;
  uri: string;
  video?: ComposerVideo;
  file?: Pick<import('@lucidity/shared').HarnessFile, 'name' | 'mediaType'>;
}
