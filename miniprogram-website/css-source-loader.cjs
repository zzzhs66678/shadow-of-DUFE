// eslint-disable-next-line @typescript-eslint/no-require-imports -- Webpack invokes this build-only CommonJS loader.
const path = require('node:path');
module.exports = function websiteCssSource(source) {
  if (this.resourcePath !== path.resolve(__dirname, '../app/globals.css')) return source;
  // Test strings and artifacts are not application utility classes.
  const application = path.resolve(__dirname, '../app').replaceAll('\\', '/');
  return source.replace('@import "tailwindcss";', `@import "tailwindcss" source(none);\n@source "${application}";`);
};
