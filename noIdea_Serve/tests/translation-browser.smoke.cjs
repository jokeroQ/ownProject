process.env.THEME_SETTINGS_FOCUS = 'workspace-features';
process.env.TRANSLATION_TEST = '1';
process.env.THEME_SETTINGS_SCENARIO = require('node:path').join(__dirname, 'translation-scenarios.cjs');
require('./theme-browser.smoke.cjs');
