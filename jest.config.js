module.exports = {
  testEnvironment: 'node',
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json', diagnostics: false }], '^.+\\.js$': '<rootDir>/scripts/jest-esm.js' },
  // Only the PDF library's parts are ES modules
  transformIgnorePatterns: ['/node_modules/(?!(fontkit|linebreak|restructure|unicode-properties|unicode-trie|brotli|dfa|png-js|@noble)/)'],
  moduleNameMapper: { '^@hs/shared$': '<rootDir>/libs/shared/src/index.ts' },
  testRegex: '(\\.spec|\\.e2e)\\.ts$',
  roots: ['<rootDir>/apps/api', '<rootDir>/libs', '<rootDir>/scripts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  testTimeout: 30000,
};
