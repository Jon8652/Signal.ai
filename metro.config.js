const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
config.maxWorkers = 4;
config.resolver.blockList = [/[/\\]\.android-build[/\\].*/, /[/\\]artifacts[/\\].*/];
module.exports = config;
