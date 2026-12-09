import assert from 'node:assert/strict';
import test from 'node:test';
import { requestTaskSearch, takeTaskSearch, useTaskSearchRequest } from './taskSearchRequest';

test('each search is taken once, and the same words can be searched again', () => {
  requestTaskSearch('SST');
  assert.equal(takeTaskSearch(), 'SST');
  assert.equal(takeTaskSearch(), null);
  requestTaskSearch('SST');
  assert.equal(useTaskSearchRequest.getState().query, 'SST');
  assert.equal(takeTaskSearch(), 'SST');
});

test('the newest search wins when the screen has not taken the last one', () => {
  requestTaskSearch('SST');
  requestTaskSearch('SSD');
  assert.equal(takeTaskSearch(), 'SSD');
});
