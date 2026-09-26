export type ParakeetSttAndroidModuleEvents = {
  onPartial: (event: { sessionId: number; text: string }) => void;
  onFinal: (event: { sessionId: number; text: string }) => void;
  onError: (event: { sessionId: number; message: string }) => void;
  onKokoroDownloadProgress: (event: { progress: number }) => void;
  onDownloadProgress: (event: { progress: number }) => void;
};
