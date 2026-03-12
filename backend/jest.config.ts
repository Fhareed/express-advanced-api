import type { Config } from 'jest';

const config: Config = {
    preset: 'ts-jest',
    testEnvironment: 'node',
    roots: ['<rootDir>/tests'],
    testMatch: ['**/*.test.ts'],
    verbose: true,
    forceExit: true,
    // Ensure timers mocking works correctly with ts-jest
    transform: {
        '^.+\\.ts$': 'ts-jest',
    },
};

export default config;
