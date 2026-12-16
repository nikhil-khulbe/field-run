/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  // One MongoDB at a time, so a first run downloads the binary only once.
  maxWorkers: 1,
  roots: ['<rootDir>/test'],
  transform: { '^.+\\.ts$': '@swc/jest' },
  // The first run downloads a MongoDB binary.
  testTimeout: 120000,
};
