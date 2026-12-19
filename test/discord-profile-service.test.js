const test = require('node:test');
const assert = require('node:assert/strict');
const { maskToken, createDiscordHttpError, hintForStatus } = require('../src/dashboard/services/discordProfileService');

test('maskToken tidak membocorkan token, hanya panjangnya', () => {
    assert.equal(maskToken('abcdefghijklmno'), 'len=15');
    assert.equal(maskToken(''), 'kosong');
    assert.equal(maskToken(null), 'kosong');
});

test('createDiscordHttpError menyimpan status/code/message/retryAfter', () => {
    const err401 = createDiscordHttpError(401, '{"message":"401: Unauthorized","code":0}', {}, 'token123');
    assert.equal(err401.status, 401);
    assert.equal(err401.code, 0);
    assert.match(err401.message, /401: Unauthorized/);
    assert.equal(err401.token, 'len=8');
    assert.match(hintForStatus(401, err401), /Token invalid\/expired/i);

    const err429 = createDiscordHttpError(429, '{"message":"You are being rate limited.","retry_after":5.5}', {}, 'token123');
    assert.equal(err429.status, 429);
    assert.equal(err429.retryAfter, 5.5);
    assert.match(hintForStatus(429, err429), /5\.5/);
});

test('hintForStatus menjelaskan error jaringan', () => {
    assert.match(hintForStatus(0, { code: 'ENOTFOUND' }), /ENOTFOUND/);
    assert.match(hintForStatus(500, {}), /Discord sedang error/);
});
