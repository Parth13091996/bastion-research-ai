import express, { Express, Request, Response } from 'express'
import dotenv from 'dotenv'
import cors from 'cors'
import cookieParser from 'cookie-parser'
// Route imports
import userRoutes from './routes/user.routes'
import jobRoutes from './routes/job.routes'
import membershipRoutes from './routes/membership.routes'
import couponRoutes from './routes/coupon.routes'
import applicationRoutes from './routes/application.routes'
import adminRoutes from './routes/admin.routes'
import analyticsRoutes from './routes/analytics.routes'
import contentRoutes from './routes/content.routes'
import authRoutes from './routes/auth.routes'
import cashfreeRoutes from './routes/cashfree.routes'
import contactRoutes from './routes/contact.routes'
import leadsRoutes from './routes/leads.routes'
import otpRoutes from './routes/otp.routes'
import filesRoutes from './routes/files.routes'
import digioRoutes from './routes/digio.routes'
import mailChimpRoutes from './routes/mailchimp.routes'
import recommendationRoutes from './routes/recommendation.routes'
import settingsRoutes from './routes/settings.routes'
import scratchPadRoutes from './routes/scratchpad.routes'
import { startSubscriptionExpiryReminderJob } from './automations/subscriptionReminder.scheduler'
import { startFreeMemberWhatsappJob } from './services/free-member-whatsapp.service'
import webinarRegistrationsRoutes from './routes/webinar-registrations.routes'
import redFlagsRoutes from './routes/red-flags.routes'
import staffRoutes from './routes/staff.routes'
import qnaRoutes from './routes/qna.routes'
import subscriptionWhatsappRoutes from './routes/subscription-whatsapp.routes'
import publicRoutes from './routes/public.routes'

import fs from 'fs'
import path from 'path'

// Load environment variables (.env.development if .env doesn't exist)
const envPath = fs.existsSync(path.resolve(process.cwd(), '.env'))
  ? path.resolve(process.cwd(), '.env')
  : path.resolve(process.cwd(), '.env.development');
dotenv.config({ path: envPath });

const app: Express = express()
const port = Number(process.env.PORT) || 3001

const normalizeOrigin = (origin: string) => origin.trim().replace(/\/$/, '')

const withWwwVariant = (origin: string) => {
  try {
    const parsed = new URL(origin)
    if (parsed.hostname.startsWith('www.')) {
      parsed.hostname = parsed.hostname.replace(/^www\./, '')
    } else {
      parsed.hostname = `www.${parsed.hostname}`
    }
    return normalizeOrigin(parsed.origin)
  } catch {
    return null
  }
}

const configuredOrigins = (process.env.FRONTEND_URL || '')
  .split(',')
  .map(normalizeOrigin)
  .filter(Boolean)

const allowedOrigins = new Set(
  configuredOrigins.flatMap((origin) => {
    const wwwVariant = withWwwVariant(origin)
    return wwwVariant ? [origin, wwwVariant] : [origin]
  })
)

const isBastionOrigin = (origin: string) => {
  try {
    const { protocol, hostname } = new URL(origin)
    return (
      protocol === 'https:' &&
      (/(^|\.)bastionresearch\.in$/.test(hostname) ||
        /(^|\.)web\.app$/.test(hostname) ||
        /(^|\.)firebaseapp\.com$/.test(hostname))
    )
  } catch {
    return false
  }
}

const isLocalDevOrigin = (origin: string) => {
  try {
    const { hostname } = new URL(origin)
    return ['localhost', '127.0.0.1'].includes(hostname)
  } catch {
    return false
  }
}

const healthcheckPayload = () => ({
  status: 'ok',
  message: 'Server is healthy',
  uptime: process.uptime(),
  timestamp: new Date().toISOString(),
})

// Keep the healthcheck dependency-free and ahead of heavier middleware so
// uptime monitors can distinguish app health from CORS/body-parser issues.
app.get('/healthcheck', (req: Request, res: Response) => {
  res
    .status(200)
    .set('Cache-Control', 'no-store')
    .json(healthcheckPayload())
})

app.head('/healthcheck', (req: Request, res: Response) => {
  res.status(200).set('Cache-Control', 'no-store').end()
})

// Middleware
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true)

      const normalizedOrigin = normalizeOrigin(origin)
      if (
        allowedOrigins.has(normalizedOrigin) ||
        isBastionOrigin(normalizedOrigin) ||
        (process.env.NODE_ENV !== 'production' &&
          isLocalDevOrigin(normalizedOrigin))
      ) {
        return callback(null, true)
      }

      // Do not throw from CORS middleware: throwing converts otherwise healthy
      // public API requests into 500 responses without CORS headers.
      return callback(null, false)
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'Accept',
      'Origin',
      'Cookie',
      'Set-Cookie',
      'x-access-token',
      'x-refresh-token',
    ],
    exposedHeaders: ['Set-Cookie', 'x-access-token', 'x-refresh-token'],
    optionsSuccessStatus: 200, // For legacy browser support
  })
)
app.use(
  express.json({
    limit: '50mb',
    verify: (req: any, res, buf) => {
      req.rawBody = buf?.toString?.()
    },
  })
)
app.use(express.urlencoded({ limit: '50mb', extended: true }))
app.use(cookieParser())

// API Routes
app.use('/api/auth', authRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/cashfree', cashfreeRoutes)
app.use('/api/otp', otpRoutes)
app.use('/api/coupons', couponRoutes)
app.use('/api', userRoutes)
app.use('/api', jobRoutes)
app.use('/api', applicationRoutes)
app.use('/api', membershipRoutes)
app.use('/api/analytics', analyticsRoutes)
app.use('/content', contentRoutes)
app.use('/api/mailchimp', mailChimpRoutes)
app.use('/api', contactRoutes)
app.use('/api', leadsRoutes)
app.use('/api/files', filesRoutes)
app.use('/api/digio', digioRoutes)
app.use('/api', recommendationRoutes)
app.use('/api', settingsRoutes)
app.use('/api', scratchPadRoutes)
app.use('/api', webinarRegistrationsRoutes)
app.use('/api', redFlagsRoutes)
app.use('/api', staffRoutes)
app.use('/api', qnaRoutes)
app.use('/api', subscriptionWhatsappRoutes)
app.use('/api/public/v1', publicRoutes)

app.set('trust proxy', 1) // if you use secure cookies or rely on req.protocol

// Root endpoint
app.get('/', (req: Request, res: Response) => {
  res
    .status(200)
    .json({ status: 'ok', message: 'Express + TypeScript Server running!' })
})

const host = '0.0.0.0'
app.listen(port, host, () => {
  console.log(`[server]: Server is running at http://${host}:${port}`)
  console.log("AUTH CONFIG:", {
    NODE_ENV: process.env.NODE_ENV,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
    FRONTEND_URL: process.env.FRONTEND_URL,
  });
})

startSubscriptionExpiryReminderJob()
startFreeMemberWhatsappJob()

export default app
