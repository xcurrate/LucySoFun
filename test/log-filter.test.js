const test = require('node:test');
const assert = require('node:assert/strict');
const { filterLogEntries } = require('../logger');

const entry = (accountIds, rawPlainLine, important = true) => ({ accountIds, rawPlainLine, important });

test('filter log per akun hanya cocok prefix, bukan ID di isi pesan', () => {
    const entries = [
        entry(['1515658233174294569'], '[account:1515658233174294569 user:neovert] Sent: lb'),
        entry(['999'], '[account:999 user:other] Sent: lcurse 1515658233174294569'),
        entry([], '[account] Status config diubah dari dashboard')
    ];

    const lines = filterLogEntries(entries, { accountId: '1515658233174294569' });

    assert.deepEqual(lines.map(item => item.rawPlainLine), [
        '[account:1515658233174294569 user:neovert] Sent: lb'
    ]);
});

test('filter log per akun mengabaikan baris global', () => {
    const entries = [
        entry(['111'], '[account:111] foo'),
        entry([], '[account] global')
    ];

    assert.equal(filterLogEntries(entries, { accountId: '111' }).length, 1);
});

test('filter global hanya menampilkan baris important', () => {
    const entries = [
        entry(['111'], '[account:111] important', true),
        entry(['111'], '[account:111] not important', false)
    ];

    assert.equal(filterLogEntries(entries, { globalOnly: true }).length, 1);
});
