const { withGradleProperties } = require('expo/config-plugins');

module.exports = (config) => withGradleProperties(config, (project) => {
  const key = 'AsyncStorage_db_size_in_MB';
  project.modResults = project.modResults.filter((entry) => entry.type !== 'property' || entry.key !== key);
  project.modResults.push({ type: 'property', key, value: '32' });
  return project;
});
