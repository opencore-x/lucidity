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

test('uploaded documents keep metadata in history and only send an ID over the chat wire', () => {
  const upload = { fileId: 'id', computerId: 'mac', uri: 'local.pdf', name: 'Report.pdf', mediaType: 'application/pdf', size: 20_000_000, md5: 'a'.repeat(32) };
  const attachment = { uri: upload.uri, upload, file: { name: upload.name, mediaType: upload.mediaType, dataBase64: '' },
    mediaType: 'image/jpeg' as const, dataBase64: '' };
  assert.deepEqual(attachmentPayload([attachment]), { images: [], videos: [], files: [], uploadedFiles: ['id'] });
  assert.deepEqual(attachmentEcho(attachment).upload, upload);
  assert.equal(JSON.stringify(attachmentEcho(attachment)).includes('dataBase64'), false);
});

test('prepared photos send ordered vision references while retaining their local bubble preview', () => {
  const photos = ['first', 'second'].map(fileId => ({ uri: `file://${fileId}.jpg`, mediaType: 'image/jpeg' as const,
    dataBase64: 'cGhvdG8=', imageUpload: { fileId } }));
  assert.deepEqual(attachmentPayload(photos), { images: [], videos: [], files: [], uploadedImages: ['first', 'second'] });
  assert.equal(attachmentEcho(photos[0]).uri, 'file://first.jpg');
  assert.equal(JSON.stringify(attachmentEcho(photos[0])).includes('dataBase64'), false);
});
