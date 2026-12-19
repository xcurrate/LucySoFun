const test = require('node:test');
const assert = require('node:assert/strict');
const { maskToken, classifyLoginError, describeDiscordError } = require('../src/core/client');

test('maskToken hanya menampilkan panjang token', () => {
    assert.equal(maskToken('abcdefghijklmnop'), 'len=16');
    assert.equal(maskToken(''), 'kosong');
});

test('classifyLoginError mengenali 401/429/5xx/network', () => {
    assert.match(classifyLoginError({ status: 401 }), /token invalid\/expired/i);
    assert.match(classifyLoginError({ status: 429 }), /rate limited/i);
    assert.match(classifyLoginError({ status: 502 }), /Discord server error/i);
    assert.match(classifyLoginError({ code: 'ENOTFOUND' }), /network \(ENOTFOUND\)/i);
});

test('classifyLoginError mengenali TOKEN_INVALID dari library selfbot', () => {
    assert.match(classifyLoginError({ code: 'TOKEN_INVALID', message: 'An invalid token was provided.' }), /regenerate the token/i);
    assert.match(classifyLoginError({ code: 40001, message: 'Unauthorized' }), /token invalid\/expired/i);
});

test('describeDiscordError memuat detail diagnostik', () => {
    const text = describeDiscordError({
        name: 'DiscordAPIError',
        status: 401,
        code: 40001,
        message: 'Unauthorized',
        method: 'POST',
        path: '/api/v9/auth/login',
        body: { message: 'Unauthorized', code: 40001 }
    });
    assert.match(text, /name=DiscordAPIError/);
    assert.match(text, /status=401/);
    assert.match(text, /code=40001/);
    assert.match(text, /method=POST/);
    assert.match(text, /path=\/api\/v9\/auth\/login/);
    assert.match(text, /hint=token invalid\/expired/i);
});
