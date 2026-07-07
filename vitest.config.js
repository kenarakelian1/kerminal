import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.js', 'shared/**/*.test.js', 'src/**/*.test.js'],
    globals: false
  }
})
