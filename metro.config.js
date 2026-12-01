const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
config.maxWorkers = 4;
config.resolver.blockList = [/[/\\]\.android-build[/\\].*/, /[/\\]artifacts[/\\].*/];
const getTransformOptions = config.transformer.getTransformOptions;
config.transformer.getTransformOptions = async (entries, options, getDependenciesOf) => {
  const defaults = await getTransformOptions(entries, options, getDependenciesOf);
  if (options.platform !== 'android' || options.dev) return defaults;
  return { ...defaults, transform: { ...defaults.transform, inlineRequires: true } };
};
module.exports = config;
