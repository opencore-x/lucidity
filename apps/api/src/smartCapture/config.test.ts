import { test } from 'node:test';
import assert from 'node:assert/strict';
import { smartCaptureConfig } from './config.js';

test('optional smart capture fails closed for invalid config and shared development databases', () => {
  const valid = { JEV_CAPTURE_ENABLED: 'true', AI_GATEWAY_API_KEY: 'fixture', JEV_CAPTURE_DAILY_LIMIT: '100', DATABASE_URL: 'postgresql://localhost/test' };
  assert.equal(smartCaptureConfig(valid).enabled, true);
  for (const overrides of [{ AI_GATEWAY_API_KEY: '' }, { AI_GATEWAY_API_KEY: 'bad\nkey' }, { JEV_CAPTURE_DAILY_LIMIT: 'NaN' }, { JEV_CAPTURE_DAILY_LIMIT: '0' }, { JEV_CAPTURE_DAILY_LIMIT: '1.5' }, { JEV_CAPTURE_ENABLED: 'false' }])
    assert.equal(smartCaptureConfig({ ...valid, ...overrides }).enabled, false);
  const shared = { ...valid, DATABASE_URL: 'postgresql://shared.example/test' };
  assert.equal(smartCaptureConfig(shared).enabled, false);
  assert.equal(smartCaptureConfig({ ...shared, RENDER: 'true' }).enabled, true);
  assert.equal(smartCaptureConfig({ ...shared, JEV_CAPTURE_ALLOW_REMOTE_DATABASE: 'true' }).enabled, true);
});
