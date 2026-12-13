const test = require('node:test');
const assert = require('node:assert/strict');
const createVoiceManager = require('../src/managers/voice');
const createConfigManager = require('../src/dashboard/services/configManager');
const createSettingsTabs = require('../src/dashboard/ui/settingsTabs');
const CONSTANTS = require('../src/constants');

test('voice default: microphone off (selfMute true), selfDeaf false', () => {
    const state = { config: { settings: { voice: { enabled: true, channelId: 'vc-1' } } } };
    const voice = createVoiceManager(state, { save: () => {} });
    assert.deepEqual(voice.getSettings(), { enabled: true, channelId: 'vc-1', selfMute: true, selfDeaf: false });
    assert.deepEqual(voice.buildJoinOptions(), { selfMute: true, selfDeaf: false });
});

test('voice respects selfMute/selfDeaf false', () => {
    const state = { config: { settings: { voice: { enabled: true, channelId: 'vc-1', selfMute: false, selfDeaf: false } } } };
    const voice = createVoiceManager(state, { save: () => {} });
    assert.deepEqual(voice.buildJoinOptions(), { selfMute: false, selfDeaf: false });
});

test('dashboard save persists voice self mute/deafen', () => {
    const cm = createConfigManager({
        configPath: 'unused.json',
        fileService: { readJson: () => ({}), writeJson: () => true },
        CONSTANTS
    });
    const config = cm.ensureShape({ token: '', settings: {} });

    // Checkbox unchecked tidak dikirim -> false.
    cm.applySave(config, { voiceEnabled: 'on', voiceChannelId: 'vc-1', voiceSelfMute: 'on' });
    assert.equal(config.settings.voice.selfMute, true);
    assert.equal(config.settings.voice.selfDeaf, false);

    cm.applySave(config, { voiceEnabled: 'on', voiceChannelId: 'vc-1', voiceSelfDeaf: 'on' });
    assert.equal(config.settings.voice.selfMute, false);
    assert.equal(config.settings.voice.selfDeaf, true);
});

test('dashboard renders voice self mute/deafen checkboxes', () => {
    const tabs = createSettingsTabs({ escapeHtml: value => String(value ?? '') });
    const html = tabs.renderLucySettings({
        config: { settings: { voice: { enabled: true, channelId: 'vc-1', selfMute: true, selfDeaf: false } } },
        voice: { enabled: true, channelId: 'vc-1', selfMute: true, selfDeaf: false }
    });

    assert.match(html, /name="voiceSelfMute" checked/);
    assert.match(html, /name="voiceSelfDeaf"/);
    assert.doesNotMatch(html, /name="voiceSelfDeaf" checked/);
});
