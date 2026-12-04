'use strict';
const { refuse } = require('./broadcast');
const { itemRoutes } = require('./itemRoutes');
const { actionRoutes } = require('./actionRoutes');
const { editRoutes } = require('./editRoutes');
const { tidyRoutes } = require('./tidyRoutes');
const { timerRoutes } = require('./timerRoutes');
const { linkRoutes } = require('./linkRoutes');
const { moderationRoutes } = require('./moderationRoutes');
const { exportRoutes } = require('./exportRoutes');

// Session routes by message type, each (ctx, conn, msg) with msg already schema-checked.
function createRoutes() {
  return {
    ...itemRoutes,
    ...actionRoutes,
    ...editRoutes,
    ...tidyRoutes,
    ...timerRoutes,
    ...linkRoutes,
    ...moderationRoutes,
    ...exportRoutes,
  };
}

module.exports = { createRoutes, refuse };
