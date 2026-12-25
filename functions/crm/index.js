'use strict';
const { createHandler } = require('./lib/app');
const { getStore } = require('./lib/store');
const { readSettings } = require('./lib/input');

module.exports = createHandler({ getStore, settings: readSettings(require('./settings.json')), adminKeyHash: process.env.ADMIN_KEY_HASH });
