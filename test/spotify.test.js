import test from 'node:test';
import assert from 'node:assert/strict';
import { challengeFor, redirectUriFor, CALLBACK_PATH } from '../src/spotify.js';

test('PKCE S256 challenge matches the RFC 7636 example', async () => {
  assert.equal(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('redirect URI: localhost becomes 127.0.0.1 (Spotify rejects "localhost")', () => {
  assert.equal(redirectUriFor('http://localhost:8787'), `http://127.0.0.1:8787${CALLBACK_PATH}`);
  assert.equal(redirectUriFor('http://127.0.0.1:8787'), 'http://127.0.0.1:8787/api/auth/spotify/callback');
  assert.equal(redirectUriFor('https://concert-compass.example.workers.dev'), 'https://concert-compass.example.workers.dev/api/auth/spotify/callback');
});
