import Fastify from 'fastify'
import healthRoutes from './routes/health.js'

export function buildApp(db) {
  const app = Fastify({ logger: false })
  app.decorate('db', db)
  app.register(healthRoutes)
  return app
}
