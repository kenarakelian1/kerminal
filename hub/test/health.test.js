import { test, expect } from 'vitest'
import { makeApp } from './helpers.js'

test('GET /health returns ok', async () => {
  const { app } = await makeApp()
  const res = await app.inject({ method: 'GET', url: '/health' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ ok: true })
  await app.close()
})
