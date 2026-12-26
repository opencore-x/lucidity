const supported: Record<string, readonly string[]> = {
  'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/gif': ['.gif'],
  'image/webp': ['.webp'], 'image/heic': ['.heic'], 'image/avif': ['.avif'],
  'application/pdf': ['.pdf'], 'text/plain': ['.txt', '.log'], 'text/markdown': ['.md'],
  'text/csv': ['.csv'], 'application/json': ['.json'],
  'video/mp4': ['.mp4'], 'video/quicktime': ['.mov'],
};

export function nativePreviewExtension(name: string, mediaType: string) {
  const extension = name.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase();
  return extension && supported[mediaType]?.includes(extension) ? extension : undefined;
}
