const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldReconnect } = require('../src/core/client');

test('watchdog: reconnect bila client belum ada', () => {
    assert.equal(shouldReconnect({}, 1000), true);
});

test('watchdog: tidak reconnect bila client ready', () => {
    const state = { client: { isReady: () => true } };
    assert.equal(shouldReconnect(state, 1000), false);
});

test('watchdog: reconnect bila client tidak ready lebih dari 2 menit', () => {
    const state = { client: { isReady: () => false }, clientCreatedAt: 0 };
    assert.equal(shouldReconnect(state, 60_000), false);
    assert.equal(shouldReconnect(state, 120_000), true);
});

test('watchdog: tidak reconnect saat clientDeleted atau dalam backoff', () => {
    assert.equal(shouldReconnect({ clientDeleted: true }, 999_999), false);
    assert.equal(shouldReconnect({ clientNextReconnectAt: 2_000 }, 1_000), false);
});

test('watchdog: acuan terakhir ready memakai clientReadyAt', () => {
    const state = { client: { isReady: () => false }, clientCreatedAt: 0, clientReadyAt: 100_000 };
    assert.equal(shouldReconnect(state, 150_000), false);
    assert.equal(shouldReconnect(state, 220_000), true);
});
