process.env.THEME_SETTINGS_FOCUS = 'workspace-features';
process.env.QUESTION_BANK_TEST = '1';
process.env.THEME_SETTINGS_SCENARIO = require('node:path').join(__dirname, 'contained-scroll-scenarios.cjs');
require('./theme-browser.smoke.cjs');
