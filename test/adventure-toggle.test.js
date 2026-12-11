const test = require('node:test');
const assert = require('node:assert/strict');

const CONSTANTS = require('../src/constants');
const createConfigManager = require('../src/dashboard/services/configManager');
const createSettingsTabs = require('../src/dashboard/ui/settingsTabs');

const createConfig = () => {
    const configManager = createConfigManager({
        configPath: 'unused.json',
        fileService: { readJson: () => ({}), writeJson: () => true },
        CONSTANTS
    });
    return { configManager, config: configManager.ensureShape({ token: '', settings: {} }) };
};

test('Auto Adventure has an on/off checkbox in the dashboard', () => {
    const settingsTabs = createSettingsTabs({ escapeHtml: value => String(value ?? '') });
    const html = settingsTabs.renderLucySettings({
        config: { settings: { adventure: { enabled: true, channelId: 'chan-adv' } } },
        adventure: { enabled: true, channelId: 'chan-adv' }
    });

    assert.match(html, /name="adventurePresent" value="true"/);
    assert.match(html, /name="adventureEnabled" checked/);
    assert.match(html, /name="adventureChannelId" value="chan-adv"/);
    assert.match(html, /name="adventureRoute"/);
    assert.match(html, /value="safe" selected/);
});

test('dashboard save persists the Auto Adventure route', () => {
    const { configManager, config } = createConfig();

    configManager.applySave(config, {
        adventurePresent: 'true',
        adventureChannelId: 'chan-adv',
        adventureRoute: 'bold'
    });
    assert.equal(config.settings.adventure.route, 'bold');

    configManager.applySave(config, {
        adventurePresent: 'true',
        adventureChannelId: 'chan-adv'
    });
    assert.equal(config.settings.adventure.route, 'bold', 'route dipertahankan saat field tidak dikirim');
});

test('dashboard save persists the Auto Adventure checkbox', () => {
    const { configManager, config } = createConfig();

    configManager.applySave(config, {
        adventurePresent: 'true',
        adventureEnabled: 'on',
        adventureChannelId: 'chan-adv'
    });
    assert.equal(config.settings.adventure.enabled, true);
    assert.equal(config.settings.adventure.channelId, 'chan-adv');

    configManager.applySave(config, {
        adventurePresent: 'true',
        adventureChannelId: 'chan-adv'
    });
    assert.equal(config.settings.adventure.enabled, false);

    configManager.applySave(config, { action: 'start' });
    assert.equal(config.settings.adventure.enabled, false);
    assert.equal(config.settings.adventure.channelId, 'chan-adv');

    configManager.applyAction(config, 'adventureStart');
    assert.equal(config.settings.adventure.enabled, true);
});
