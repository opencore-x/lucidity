export interface ComposerVideo {
  id: string;
  computerId: string;
  uri: string;
  name: string;
  size: number;
  duration: number;
}
export interface AttachmentEcho {
  uri: string;
  video?: ComposerVideo;
}
