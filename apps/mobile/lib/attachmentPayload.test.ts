import test from 'node:test';
import assert from 'node:assert/strict';
import { attachmentPayload, attachmentEcho, attachmentKind } from './attachmentPayload';

test('mixed documents, photos and videos use their own wire payloads', () => {
  const photo = { uri: 'photo.jpg', mediaType: 'image/jpeg' as const, dataBase64: 'cGhvdG8=' };
  const video = { ...photo, uri: 'thumbnail.jpg', video: { id: 'clip' } };
  const file = { name: 'Report.pdf', mediaType: 'application/pdf', dataBase64: 'cGRm' };
  const document = { uri: 'report.pdf', mediaType: 'image/jpeg' as const, dataBase64: '', file };
  assert.deepEqual(attachmentPayload([photo, document, video]), {
    images: [
      { mediaType: photo.mediaType, dataBase64: photo.dataBase64 },
      { mediaType: photo.mediaType, dataBase64: photo.dataBase64 },
    ],
    videos: ['clip'],
    files: [file],
  });
  const echo = attachmentEcho(document);
  assert.deepEqual(echo.file, { name: file.name, mediaType: file.mediaType });
  assert.equal(JSON.stringify(echo).includes('dataBase64'), false);
});
test('Files classifies photos and videos even when the provider omits their MIME type', () => {
  assert.equal(attachmentKind('', 'IMG.HEIC'), 'image');
  assert.equal(attachmentKind('', 'Clip.MOV'), 'video');
  assert.equal(attachmentKind('video/mp4', 'download'), 'video');
  assert.equal(attachmentKind('application/pdf', 'Report.pdf'), 'file');
  assert.equal(attachmentKind('', 'data.csv'), 'file');
});
