module.exports = function (api) {
  api.cache(true);
  return {
    presets: [['babel-preset-expo', { jsxImportSource: 'nativewind' }], 'nativewind/babel'],
    // Drizzle migrations are bundled as strings.
    plugins: [['inline-import', { extensions: ['.sql'] }]],
  };
};
