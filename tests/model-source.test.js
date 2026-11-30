import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyModelFiles, isJsonResponse, normalizeModelBase } from '../src/model-source.js';

test('model address points at the export directory', () => {
  assert.equal(
    normalizeModelBase('/models/mvp1', 'http://127.0.0.1:5173/'),
    'http://127.0.0.1:5173/models/mvp1/',
  );
  assert.equal(
    normalizeModelBase('https://teachablemachine.withgoogle.com/models/abc/model.json'),
    'https://teachablemachine.withgoogle.com/models/abc/',
  );
  assert.equal(
    normalizeModelBase('https://teachablemachine.withgoogle.com/models/abc/metadata.json?x=1'),
    'https://teachablemachine.withgoogle.com/models/abc/',
  );
});

test('model address rejects empty and non-http values', () => {
  assert.throws(() => normalizeModelBase('   '), /model address/);
  assert.throws(() => normalizeModelBase('ftp://example.com/models/'), /http/);
});

test('only JSON responses count as model files', () => {
  assert.equal(isJsonResponse(new Response('{}', {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })), true);
  assert.equal(isJsonResponse(new Response('<html></html>', {
    status: 200,
    headers: { 'content-type': 'text/html' },
  })), false);
  assert.equal(isJsonResponse(new Response('{}', {
    status: 404,
    headers: { 'content-type': 'application/json' },
  })), false);
});

test('exported files are recognized by name', () => {
  const files = classifyModelFiles([
    { name: 'weights.bin' },
    { name: 'metadata.json' },
    { name: 'model.json' },
  ]);
  assert.equal(files.model.name, 'model.json');
  assert.equal(files.metadata.name, 'metadata.json');
  assert.equal(files.weights.name, 'weights.bin');
  assert.throws(() => classifyModelFiles([{ name: 'model.json' }]), /model\.json/);
});
