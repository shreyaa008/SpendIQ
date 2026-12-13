export default {
  testEnvironment: 'node',
  transform: {},
  testMatch: ['<rootDir>/tests/jest/**/*.test.js'],
  collectCoverageFrom: [
    'src/services/analytics.js',
    'src/services/forecast.js',
    'src/utils/stats.js',
  ],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov'],
};
