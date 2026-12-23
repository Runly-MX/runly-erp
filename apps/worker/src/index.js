import { formatLogTimestamp } from '@runly/core'
import { config as loadEnv } from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pkg from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { withAccentInsensitiveSearch } from '../../api/src/lib/prisma-accent-search.js'
import pg from 'pg'
import { createNotificationDeliveryWorker, resolveAppBaseUrl } from '../../api/src/services/notification-delivery-worker.js'
import { createNotificationDigestService } from '../../api/src/services/notification-digest-service.js'
import { createCalendarNotificationService } from '../../api/src/routes/calendar/calendar-notification-service.js'
import { createSyncLogCleanupWorker } from '../../api/src/services/sync-cleanup-worker.js'
import { createModuleBackupService } from '../../api/src/services/module-backup-service.js'
import { createCompanyDeletionService } from '../../api/src/services/company-deletion-service.js'
import { createWebsiteCheckoutService } from '../../api/src/services/website-checkout-service.js'
import { createCompanyDeletionResources } from '../../api/src/services/company-deletion-resources.js'
import { createDomainEventDispatcher } from '../../api/src/services/domain-events/dispatcher.js'
import { createModuleServices } from '../../api/src/services/module-services/module-services.js'
import { createFilesService } from '../../api/src/services/files-service.js'
import { createTrashRegistry } from '../../api/src/services/trash/trash-registry.js'
import { runAutoPurge } from '../../api/src/services/trash/trash-retention.js'
import { createTimeService } from '../../api/src/routes/projects/projects-time-service.js'
import { createAutomationRunsService } from '../../api/src/services/automation-runs-service.js'
import { createAutomationWorker } from '../../api/src/services/automation-worker-service.js'
import { purgeExpiredEvidence } from '../../api/src/routes/attendance/attendance-evidence.js'
import { createLmsSessionService } from '../../api/src/routes/lms/lms-session-service.js'
import { createLmsNotifier } from '../../api/src/routes/lms/lms-notify.js'
// Workers only execute module code: always the active tree (read-only in isolated mode).
import { resolveActiveModulesDir as resolveModulesDir } from '../../api/src/services/module-upload-service.js'
import { configureModuleTrust } from '../../api/src/lib/module-trust.js'
import { resolveGoogleCalendarConfig } from '../../api/src/routes/calendar/google/google-config.js'
import { createGoogleTokenCrypto } from '../../api/src/routes/calendar/google/google-token-crypto.js'
import { createGoogleCalendarConnectionService } from '../../api/src/routes/calendar/google/google-connection-service.js'
import { createGoogleOAuthService } from '../../api/src/routes/calendar/google/google-oauth-service.js'
import { createGoogleCalendarEventsService } from '../../api/src/routes/calendar/google/google-calendar-events-service.js'
import { createGoogleCalendarEventLinkService } from '../../api/src/routes/calendar/google/google-calendar-event-link-service.js'
import { createGoogleCalendarInitialImportService } from '../../api/src/routes/calendar/google/google-calendar-initial-import-service.js'
import {
  createGoogleCalendarImportRecoveryService,
  GOOGLE_IMPORT_RECOVERY_INTERVAL_MS,
} from '../../api/src/routes/calendar/google/google-calendar-import-recovery-service.js'
import { createNotificationService } from '../../api/src/services/notification-service.js'
import { createProjectsNotificationService } from '../../api/src/routes/projects/projects-notification-service.js'
import { createRecurringTasksService } from '../../api/src/routes/projects/projects-recurring-service.js'
import { createWalletsService as createPfmWalletsService } from '../../api/src/routes/pfm/wallets-service.js'
import { createMovementsService as createPfmMovementsService } from '../../api/src/routes/pfm/movements-service.js'
import { createPfmCalendarBridge } from '../../api/src/routes/pfm/pfm-calendar-bridge.js'
import { createRecurringService as createPfmRecurringService } from '../../api/src/routes/pfm/recurring-service.js'
import { createReceiptsService as createPfmReceiptsService } from '../../api/src/routes/pfm/receipts-service.js'
import { createBudgetsService as createPfmBudgetsService } from '../../api/src/routes/pfm/budgets-service.js'
import { createInvestmentsService as createPfmInvestmentsService } from '../../api/src/routes/pfm/investments-service.js'
import { createVisionService as createPfmVisionService } from '../../api/src/services/vision-service.js'
import { createSupabaseAdminClient } from '../../api/src/services/supabase-admin.js'
import { createGrowthAggregationWorker } from '../../api/src/services/growth-aggregation-worker.js'
import { createGrowthErrorSpikeWorker } from '../../api/src/services/growth-error-spike-worker.js'
import { createGrowthMonitorWorker } from '../../api/src/services/growth-monitor-worker.js'
import { createSmtpService, createCompanyMailer } from '../../api/src/services/smtp-service.js'
import { createCompanyBrandService } from '../../api/src/services/company-brand-service.js'
import { createBookingsNotifier } from '../../api/src/routes/bookings/bookings-notifications.js'
import { createBookingsCommandService } from '../../api/src/routes/bookings/bookings-command-service.js'
import { pruneRateBuckets } from '../../api/src/routes/bookings/bookings-rate-limit.js'
import { createBookingsCalendarProjection } from '../../api/src/routes/bookings/bookings-calendar.js'
import { createBookingsMeetings } from '../../api/src/routes/bookings/bookings-meetings.js'
import { createPosBookingsAdapter } from '../../api/src/routes/pos/pos-bookings-adapter.js'
import { createTicketingCommandService } from '../../api/src/routes/ticketing/ticketing-command-service.js'
import { createTicketingNotifier } from '../../api/src/routes/ticketing/ticketing-notifications.js'
import { createTicketingCalendarProjection } from '../../api/src/routes/ticketing/ticketing-calendar.js'
import { createGrowthPropertyHealthWorker } from '../../api/src/services/growth-property-health-worker.js'
import { expireStaleGuestSessions } from '../../api/src/routes/chat/session-expiry-job.js'
import { sweepOrphanChatAttachments } from '../../api/src/routes/chat/orphan-attachment-sweep-job.js'
import { purgeDeletedHomeConversations } from '../../api/src/services/home-conversations/purge-job.js'
import { runAiSpendJobs } from '../../api/src/services/ai/spend-jobs.js'
import { createAiRuntime } from '../../api/src/services/ai/ai-runtime.js'
import { createPurchaseApprovalChatService } from '../../api/src/services/purchase-approval-chat-service.js'
import { createChatSavedService } from '../../api/src/routes/chat/chat-saved-service.js'
import { archiveInactiveMeetingChannels } from '../../api/src/routes/chat/meeting-channel-archive-job.js'

const { PrismaClient } = pkg

const currentDir = path.dirname(fileURLToPath(import.meta.url))
loadEnv({
  path: [
    path.resolve(currentDir, '../.env.local'),
    path.resolve(currentDir, '../.env'),
    path.resolve(currentDir, '../../../.env.local'),
    path.resolve(currentDir, '../../../.env'),
  ],
})

const prismaConnectionString =
  process.env.DATABASE_URL ?? process.env.DIRECT_URL

if (!prismaConnectionString) {
  throw new Error(
    '[worker] DATABASE_URL o DIRECT_URL es requerido para iniciar Prisma',
  )
}

const pgPool = new pg.Pool({
  connectionString: prismaConnectionString,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
})
const prismaAdapter = new PrismaPg(pgPool)
const prisma = withAccentInsensitiveSearch(new PrismaClient({ adapter: prismaAdapter }))
// Same quarantine as the API: the worker also imports module automations and event handlers (F1B.1).
configureModuleTrust({ prisma, modulesDir: await resolveModulesDir() })
const workerSupabaseAdmin = createSupabaseAdminClient(process.env)
const companyDeletionService = createCompanyDeletionService({ prisma, supabaseAdmin: workerSupabaseAdmin,
  resources: createCompanyDeletionResources({ supabaseAdmin: workerSupabaseAdmin }),
})
let companyDeletionRunning = false
async function runCompanyDeletionTick() {
  if (companyDeletionRunning) return
  companyDeletionRunning = true
  try {
    const results = await companyDeletionService.tick()
    for (const result of results) if (!result.ok) console.error('[company-deletion]', result.code)
  } catch { console.error('[company-deletion] worker unavailable') }
  finally { companyDeletionRunning = false }
}
runCompanyDeletionTick()
setInterval(runCompanyDeletionTick, 60_000)
// Website W6: pending store orders whose stock hold ended are asked to Stripe; unpaid ones release their stock.
const websiteCheckout = createWebsiteCheckoutService({ prisma })
let websiteSweepRunning = false
async function runWebsiteCommerceSweepTick() {
  if (websiteSweepRunning) return
  websiteSweepRunning = true
  try {
    const out = await websiteCheckout.sweep()
    if (out.checked) console.log(`[worker] website orders ${formatLogTimestamp()} checked=${out.checked} paid=${out.paid} expired=${out.expired} cancelled=${out.cancelled} errors=${out.errors}`)
  } catch (err) { console.error('[worker] website orders sweep failed:', err?.message ?? err) }
  finally { websiteSweepRunning = false }
}
setInterval(runWebsiteCommerceSweepTick, Number(process.env.RUNLY_WEBSITE_ORDER_SWEEP_MS) || 60_000)
const deliveryWorker = createNotificationDeliveryWorker({ prisma, supabaseAdmin: workerSupabaseAdmin })
const calendarNotificationService = createCalendarNotificationService({ prisma })
const DELIVERY_INTERVAL_MS = Number(process.env.RUNLY_NOTIFICATION_DELIVERY_INTERVAL_MS ?? 30000)
const syncCleanupWorker = createSyncLogCleanupWorker({ prisma })
const SYNC_CLEANUP_INTERVAL_MS = syncCleanupWorker.SYNC_CLEANUP_INTERVAL_MS
const moduleBackupService = createModuleBackupService({ prisma })
// Automations can generate files and mail them, so their services get storage.
const workerModuleServices = () => createModuleServices({ prisma, filesService: createFilesService({ prisma, supabaseAdmin: workerSupabaseAdmin }) })
const domainEventDispatcher = createDomainEventDispatcher({ prisma, resolveModulesDir, moduleServices: workerModuleServices() })
const automationWorker = createAutomationWorker({ prisma, resolveModulesDir, moduleServices: workerModuleServices() })
const AUTOMATION_JOBS_INTERVAL_MS = Number(process.env.RUNLY_AUTOMATION_JOBS_INTERVAL_MS ?? 30_000)
const AUTOMATION_SCHEDULES_INTERVAL_MS = Number(process.env.RUNLY_AUTOMATION_SCHEDULES_INTERVAL_MS ?? 60_000)
const DOMAIN_EVENTS_INTERVAL_MS = Number(process.env.RUNLY_DOMAIN_EVENTS_INTERVAL_MS ?? 15_000)
const trashRegistry = createTrashRegistry({ prisma, supabaseAdmin: workerSupabaseAdmin, filesService: createFilesService({ prisma, supabaseAdmin: workerSupabaseAdmin }) })
const TRASH_RETENTION_INTERVAL_MS = Number(process.env.RUNLY_TRASH_RETENTION_INTERVAL_MS ?? 12 * 60 * 60 * 1000)
const projectsNotifService = createProjectsNotificationService({
  prisma,
  notificationService: createNotificationService({ prisma }),
})
const DUE_SOON_INTERVAL_MS = 60 * 60 * 1000
const recurringTasksService = createRecurringTasksService({ prisma })
const RECURRING_INTERVAL_MS = 60 * 60 * 1000
const pfmWalletsService = createPfmWalletsService({ prisma })
const pfmRecurringService = createPfmRecurringService({
  prisma,
  wallets: pfmWalletsService,
  calendarBridge: createPfmCalendarBridge({ prisma }),
})
const PFM_RECURRING_INTERVAL_MS = 60 * 60 * 1000
const pfmReceiptsService = createPfmReceiptsService({
  prisma,
  vision: createPfmVisionService({ env: process.env }),
  supabaseAdmin: workerSupabaseAdmin,
  movements: createPfmMovementsService({ prisma, wallets: pfmWalletsService }),
  wallets: pfmWalletsService,
})
const PFM_RECEIPT_INTERVAL_MS = 30 * 1000
const pfmBudgetsService = createPfmBudgetsService({
  prisma,
  notificationService: createNotificationService({ prisma }),
})
const PFM_BUDGET_INTERVAL_MS = 60 * 60 * 1000
const pfmInvestmentsService = createPfmInvestmentsService({ prisma })
const PFM_YIELD_INTERVAL_MS = 60 * 60 * 1000
const growthAggregationWorker = createGrowthAggregationWorker({ prisma })
const GROWTH_AGGREGATION_INTERVAL_MS = Number(
  process.env.RUNLY_GROWTH_AGGREGATION_INTERVAL_MS ??
    process.env.RUNLY_GROWTH_RETENTION_INTERVAL_MS ??
    60 * 60 * 1000,
)
const growthPropertyHealthWorker = createGrowthPropertyHealthWorker({
  prisma,
  notificationService: createNotificationService({ prisma }),
})
const growthMonitorWorker = createGrowthMonitorWorker({
  prisma,
  notificationService: createNotificationService({ prisma }),
  sendMail: (mail) => createSmtpService({ prisma }).sendEmail(mail),
})
const growthErrorSpikeWorker = createGrowthErrorSpikeWorker({
  prisma,
  notificationService: createNotificationService({ prisma }),
})
const GROWTH_ERROR_SPIKE_INTERVAL_MS = Number(process.env.RUNLY_GROWTH_ERROR_SPIKE_INTERVAL_MS ?? 5 * 60 * 1000)
const GROWTH_MONITOR_TICK_MS = Number(process.env.RUNLY_GROWTH_MONITOR_TICK_MS ?? 30 * 1000)
const GROWTH_HEALTH_INTERVAL_MS = Number(
  process.env.RUNLY_GROWTH_HEALTH_INTERVAL_MS ?? 60 * 60 * 1000,
)

const googleCalendarConfig = resolveGoogleCalendarConfig(process.env)
let googleImportRecoveryService = null
if (googleCalendarConfig?.configured) {
  const googleTokenCrypto = createGoogleTokenCrypto({ key: googleCalendarConfig.encryptionKey })
  const googleConnectionService = createGoogleCalendarConnectionService({
    prisma,
    tokenCrypto: googleTokenCrypto,
  })
  const googleOAuthService = createGoogleOAuthService({ config: googleCalendarConfig })
  const googleInitialImportService = createGoogleCalendarInitialImportService({
    prisma,
    eventsService: createGoogleCalendarEventsService(),
    linkService: createGoogleCalendarEventLinkService({ prisma }),
  })
  googleImportRecoveryService = createGoogleCalendarImportRecoveryService({
    prisma,
    connectionService: googleConnectionService,
    oauthService: googleOAuthService,
    tokenCrypto: googleTokenCrypto,
    initialImportService: googleInitialImportService,
  })
}

function isConnectionError(err) {
  const msg = err?.message ?? ''
  return (
    msg.includes('Server has closed the connection') ||
    msg.includes('Connection terminated') ||
    msg.includes('Connection reset') ||
    msg.includes("Can't reach database server") ||
    err?.code === 'P1001' ||
    err?.code === 'P1017'
  )
}

async function reconnect() {
  try {
    await prisma.$disconnect()
  } catch (_) {}
  try {
    await prisma.$connect()
    console.log('[worker] prisma reconnected')
  } catch (reconnErr) {
    console.error('[worker] prisma reconnect failed:', reconnErr?.message ?? reconnErr)
  }
}

// Bare setInterval ticks can stack when a pass runs longer than its interval
// (slow SMTP, dead push endpoints) or when two worker processes overlap. A
// per-tick in-flight flag keeps a single process from processing the same rows
// twice; the delivery worker's atomic claim covers the multi-process case.
const tickRunning = { automationJobs: false, automationSchedules: false, calendar: false, delivery: false, tasksDueSoon: false, domainEvents: false, trashRetention: false, attendanceEvidence: false }

async function runCalendarReminderTick() {
  if (tickRunning.calendar) return
  tickRunning.calendar = true
  try {
    const result = await calendarNotificationService.processReminders()
    if ((result?.processed ?? 0) > 0) {
      console.log(
        `[worker] calendar reminders ${formatLogTimestamp()} processed=${result.processed} published=${result.published ?? 0}`,
      )
    }
  } catch (err) {
    console.error('[worker] calendar reminder tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  } finally {
    tickRunning.calendar = false
  }
}

async function runDeliveryTick() {
  if (tickRunning.delivery) return
  tickRunning.delivery = true
  try {
    const channels = ['email', 'web_push', 'fcm']
    for (const channel of channels) {
      const result = await deliveryWorker.processPendingNotificationDeliveries({
        channel,
        limit: 50,
      })
      if (result.processed > 0) {
        console.log(
          `[worker] notification delivery channel=${channel} ${formatLogTimestamp()} processed=${result.processed} sent=${result.sent} failed=${result.failed} retrying=${result.retrying}`,
        )
      }
    }
  } catch (err) {
    console.error('[worker] notification delivery tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  } finally {
    tickRunning.delivery = false
  }
}

// Purges records deactivated longer than each company's retention (Desactivados).
// Home 3 Block C: Home conversations deleted more than 30 days ago are removed for good (messages, memory, members).
async function runHomeConversationPurgeTick() {
  if (tickRunning.homePurge) return
  tickRunning.homePurge = true
  try {
    const { purged } = await purgeDeletedHomeConversations(prisma)
    if (purged) console.log(`[worker] home conversations ${formatLogTimestamp()} purged=${purged}`)
  } catch (err) {
    console.error('[worker] home conversation purge failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  } finally {
    tickRunning.homePurge = false
  }
}

// MirAI 2.0 Block D: abandoned AI budget reservations become uncertain; settled Gateway costs are reconciled.
let aiRuntime = null
async function runAiSpendTick() {
  if (tickRunning.aiSpend) return
  tickRunning.aiSpend = true
  try {
    aiRuntime ??= createAiRuntime({ prisma })
    const { abandoned, reconciled } = await runAiSpendJobs(aiRuntime)
    if (abandoned || reconciled) console.log(`[worker] ai spend ${formatLogTimestamp()} abandoned=${abandoned} reconciled=${reconciled}`)
  } catch (err) {
    console.error('[worker] ai spend job failed:', err?.message ?? err)
    if (isConnectionError(err)) { aiRuntime = null; await reconnect() }
  } finally {
    tickRunning.aiSpend = false
  }
}

async function runTrashRetentionTick() {
  if (tickRunning.trashRetention) return
  tickRunning.trashRetention = true
  try {
    const summary = await runAutoPurge({ prisma, registry: trashRegistry })
    const purged = summary.reduce((sum, row) => sum + row.purged, 0)
    const skipped = summary.reduce((sum, row) => sum + row.skipped, 0)
    if (purged || skipped) console.log(`[worker] desactivados ${formatLogTimestamp()} purged=${purged} skipped=${skipped}`)
  } catch (err) {
    console.error('[worker] desactivados retention tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  } finally {
    tickRunning.trashRetention = false
  }
}

// Delivers domain events (domain_event_outbox) to subscribed modules.
async function runDomainEventsTick() {
  if (tickRunning.domainEvents) return
  tickRunning.domainEvents = true
  try {
    const result = await domainEventDispatcher.processDue()
    if (result.delivered || result.failed) console.log(`[worker] domain events ${formatLogTimestamp()} delivered=${result.delivered} failed=${result.failed}`)
  } catch (err) {
    console.error('[worker] domain events tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  } finally {
    tickRunning.domainEvents = false
  }
}

// Builder automations: continuations after a wait, and schedule triggers.
async function runAutomationJobsTick() {
  if (tickRunning.automationJobs) return
  tickRunning.automationJobs = true
  try {
    const result = await automationWorker.processJobs()
    if (result.done || result.failed || result.retry) console.log(`[worker] automation jobs ${formatLogTimestamp()} done=${result.done} retry=${result.retry} failed=${result.failed}`)
  } catch (err) {
    console.error('[worker] automation jobs tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  } finally {
    tickRunning.automationJobs = false
  }
}

async function runAutomationSchedulesTick() {
  if (tickRunning.automationSchedules) return
  tickRunning.automationSchedules = true
  try {
    const result = await automationWorker.processSchedules()
    if (result.fired || result.failed) console.log(`[worker] automation schedules ${formatLogTimestamp()} fired=${result.fired} failed=${result.failed}`)
  } catch (err) {
    console.error('[worker] automation schedules tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  } finally {
    tickRunning.automationSchedules = false
  }
}

// Drops pre-update module backups older than their expiry (14 days).
async function runModuleBackupCleanupTick() {
  try {
    const result = await moduleBackupService.dropExpiredBackups()
    if (result.deleted > 0) console.log(`[worker] module backup cleanup ${formatLogTimestamp()} deleted=${result.deleted}`)
  } catch (err) {
    console.error('[worker] module backup cleanup tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

async function runSyncCleanupTick() {
  try {
    const result = await syncCleanupWorker.processExpiredLogs()
    if (result.deleted > 0) {
      console.log(`[worker] sync log cleanup ${formatLogTimestamp()} deleted=${result.deleted}`)
    }
  } catch (err) {
    console.error('[worker] sync log cleanup tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

async function runTasksDueSoonTick() {
  if (tickRunning.tasksDueSoon) return
  tickRunning.tasksDueSoon = true
  try {
    const result = await projectsNotifService.processTasksDueSoon()
    if ((result?.published ?? 0) > 0) {
      console.log(
        `[worker] tasks due soon ${formatLogTimestamp()} processed=${result.processed} published=${result.published}`,
      )
    }
  } catch (err) {
    console.error('[worker] tasks due soon tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  } finally {
    tickRunning.tasksDueSoon = false
  }
}

async function runGrowthRetentionTick() {
  try {
    const result = await growthAggregationWorker.runOnce()
    const purged =
      result.purged.events +
      result.purged.sessions +
      result.purged.metrics
    if (result.aggregatedDays > 0 || purged > 0) {
      console.log(
        `[worker] growth analytics ${formatLogTimestamp()} days=${result.aggregatedDays} dimensions=${result.aggregatedDimensions} purged=${purged} watermark=${result.watermark ?? 'none'}`,
      )
    }
  } catch (err) {
  console.error('[worker] growth analytics tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

async function runGrowthErrorSpikeTick() {
  try {
    const result = await growthErrorSpikeWorker.runOnce()
    if (result.alerted > 0) {
      console.log(`[worker] growth error spikes ${formatLogTimestamp()} spikes=${result.spikes} alerted=${result.alerted}`)
    }
  } catch (err) {
    console.error('[worker] growth error spikes tick failed:', err?.message ?? err)
  }
}

let growthMonitorTickRunning = false
async function runGrowthMonitorTick() {
  if (growthMonitorTickRunning) return
  growthMonitorTickRunning = true
  try {
    const result = await growthMonitorWorker.runOnce()
    if (result.checked > 0 || result.suppressed > 0) {
      console.log(`[worker] growth monitors ${formatLogTimestamp()} checked=${result.checked} suppressed=${result.suppressed} pruned=${result.pruned}`)
    }
  } catch (err) {
    console.error('[worker] growth monitors tick failed:', err?.message ?? err)
  } finally {
    growthMonitorTickRunning = false
  }
}

async function runGrowthHealthTick() {
  try {
    const result = await growthPropertyHealthWorker.runOnce()
    if (result.flaggedInactive > 0 || result.recovered > 0) {
      console.log(
        `[worker] growth property health ${formatLogTimestamp()} checked=${result.checked} flaggedInactive=${result.flaggedInactive} recovered=${result.recovered}`,
      )
    }
  } catch (err) {
    console.error('[worker] growth property health tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

async function runGoogleImportRecoveryTick() {
  if (!googleImportRecoveryService) return

  try {
    const result = await googleImportRecoveryService.recoverStaleImports()
    if ((result?.recovered ?? 0) > 0 || (result?.failed ?? 0) > 0) {
      console.log(
        `[worker] google calendar import recovery ${formatLogTimestamp()} recovered=${result.recovered} failed=${result.failed}`,
      )
    }
  } catch (err) {
    console.error('[worker] google calendar import recovery tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

// Attendance evidence (selfies, punch coordinates) expires after each company's retention.
const ATTENDANCE_EVIDENCE_INTERVAL_MS = Number(process.env.RUNLY_ATTENDANCE_EVIDENCE_INTERVAL_MS ?? 6 * 60 * 60 * 1000)
async function runAttendanceEvidenceTick() {
  if (tickRunning.attendanceEvidence) return
  tickRunning.attendanceEvidence = true
  try {
    const totals = await purgeExpiredEvidence({ prisma, supabaseAdmin: workerSupabaseAdmin })
    if (totals.punches) console.log(`[worker] attendance evidence ${formatLogTimestamp()} punches=${totals.punches} files=${totals.files}`)
  } catch (err) {
    console.error('[worker] attendance evidence tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  } finally {
    tickRunning.attendanceEvidence = false
  }
}

// runly.lms evaluation sessions past their deadline close even when the
// participant never comes back (spec 2026-11-21 section 6). Idempotent.
const lmsSessions = createLmsSessionService({ prisma, notifier: createLmsNotifier({ notificationService: createNotificationService({ prisma }) }) })
const LMS_SESSION_SWEEP_INTERVAL_MS = Number(process.env.RUNLY_LMS_SESSION_SWEEP_INTERVAL_MS ?? 60_000)
let lmsSweepRunning = false
async function runLmsSessionSweepTick() {
  if (lmsSweepRunning) return
  lmsSweepRunning = true
  try {
    const { closed } = await lmsSessions.sweepExpired()
    if (closed) console.log(`[worker] lms sessions ${formatLogTimestamp()} closed=${closed}`)
  } catch (err) {
    console.error('[worker] lms session sweep tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  } finally {
    lmsSweepRunning = false
  }
}
setInterval(runLmsSessionSweepTick, LMS_SESSION_SWEEP_INTERVAL_MS)

console.log('Runly Worker started')
runCalendarReminderTick()
runDeliveryTick()
setInterval(() => {
  runCalendarReminderTick()
}, DELIVERY_INTERVAL_MS)
setInterval(() => {
  runDeliveryTick()
}, DELIVERY_INTERVAL_MS)
setInterval(() => {
  console.log(`[worker] heartbeat ${formatLogTimestamp()}`)
}, 30000)
runSyncCleanupTick()
setInterval(() => {
  runSyncCleanupTick()
}, SYNC_CLEANUP_INTERVAL_MS)
runModuleBackupCleanupTick()
setInterval(() => {
  runModuleBackupCleanupTick()
}, SYNC_CLEANUP_INTERVAL_MS)
setInterval(() => {
  runDomainEventsTick()
}, DOMAIN_EVENTS_INTERVAL_MS)
setTimeout(runAttendanceEvidenceTick, 90_000)
setInterval(() => {
  runAttendanceEvidenceTick()
}, ATTENDANCE_EVIDENCE_INTERVAL_MS)
// Daily / weekly summary emails: sends the ones whose hour has come (idempotent per window).
async function runDigestTick() {
  try {
    const appBaseUrl = await resolveAppBaseUrl({ prisma })
    const { sent } = await createNotificationDigestService({ prisma, appBaseUrl }).runDue()
    if (sent) console.log(`[worker] resumenes de avisos ${formatLogTimestamp()} sent=${sent}`)
  } catch (err) {
    console.error('[worker] digest tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}
setTimeout(runDigestTick, 120_000)
setInterval(runDigestTick, 15 * 60 * 1000)
// Task timers left running for more than 12 hours are closed (and flagged for review).
const taskTimeService = createTimeService({ prisma })
async function runTaskTimerTick() {
  try {
    const { closed } = await taskTimeService.closeStaleTimers()
    if (closed) console.log(`[worker] cronómetros de tareas ${formatLogTimestamp()} closed=${closed}`)
  } catch (err) {
    console.error('[worker] task timer tick failed:', err?.message ?? err)
  }
}
setTimeout(runTaskTimerTick, 100_000)
setInterval(runTaskTimerTick, 30 * 60 * 1000)
// Automation run log: keep 90 days.
const automationRunsService = createAutomationRunsService({ prisma })
async function runAutomationRunsRetentionTick() {
  try {
    const purged = (await automationRunsService.purgeOlderThan()) + (await automationWorker.jobs.purgeFinished())
    if (purged) console.log(`[worker] historial de automatizaciones ${formatLogTimestamp()} purged=${purged}`)
  } catch (err) {
    console.error('[worker] automation runs retention tick failed:', err?.message ?? err)
  }
}
setTimeout(runAutomationRunsRetentionTick, 90_000)
setInterval(runAutomationRunsRetentionTick, 6 * 60 * 60 * 1000)
setInterval(runAutomationJobsTick, AUTOMATION_JOBS_INTERVAL_MS)
setInterval(runAutomationSchedulesTick, AUTOMATION_SCHEDULES_INTERVAL_MS)
setTimeout(runAutomationJobsTick, 20_000)
setTimeout(runAutomationSchedulesTick, 25_000)
setTimeout(runTrashRetentionTick, 60_000)
setTimeout(runHomeConversationPurgeTick, 75_000)
setTimeout(runAiSpendTick, 90_000)
setInterval(runAiSpendTick, 10 * 60 * 1000)
setInterval(runHomeConversationPurgeTick, 6 * 60 * 60 * 1000)
setInterval(() => {
  runTrashRetentionTick()
}, TRASH_RETENTION_INTERVAL_MS)
runTasksDueSoonTick()
setInterval(() => {
  runTasksDueSoonTick()
}, DUE_SOON_INTERVAL_MS)
runGrowthRetentionTick()
setInterval(() => {
  runGrowthRetentionTick()
}, GROWTH_AGGREGATION_INTERVAL_MS)
runGrowthHealthTick()
setInterval(() => {
  runGrowthHealthTick()
}, GROWTH_HEALTH_INTERVAL_MS)
runGrowthMonitorTick()
setInterval(() => {
  runGrowthMonitorTick()
}, GROWTH_MONITOR_TICK_MS)
runGrowthErrorSpikeTick()
setInterval(() => {
  runGrowthErrorSpikeTick()
}, GROWTH_ERROR_SPIKE_INTERVAL_MS)
runGoogleImportRecoveryTick()
setInterval(() => {
  runGoogleImportRecoveryTick()
}, GOOGLE_IMPORT_RECOVERY_INTERVAL_MS)

async function runRecurringTasksTick() {
  try {
    const result = await recurringTasksService.processRecurringTasks()
    if ((result?.created ?? 0) > 0) {
      console.log(
        `[worker] recurring tasks ${formatLogTimestamp()} processed=${result.processed} created=${result.created}`,
      )
    }
  } catch (err) {
    console.error('[worker] recurring tasks tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

runRecurringTasksTick()
setInterval(() => {
  runRecurringTasksTick()
}, RECURRING_INTERVAL_MS)

async function runPfmRecurringTick() {
  try {
    const result = await pfmRecurringService.materializeDueRules({ now: new Date(), horizonDays: 45 })
    if ((result?.created ?? 0) > 0) {
      console.log(
        `[worker] pfm recurring ${formatLogTimestamp()} processed=${result.processed} created=${result.created}`,
      )
    }
  } catch (err) {
    console.error('[worker] pfm recurring tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

runPfmRecurringTick()
setInterval(() => {
  runPfmRecurringTick()
}, PFM_RECURRING_INTERVAL_MS)

async function runPfmReceiptTick() {
  if (!process.env.GROQ_API_KEY || !workerSupabaseAdmin) return
  try {
    const result = await pfmReceiptsService.processPendingBatch({ limit: 5 })
    if ((result?.processed ?? 0) > 0) {
      console.log(`[worker] pfm receipts ${formatLogTimestamp()} processed=${result.processed}`)
    }
  } catch (err) {
    console.error('[worker] pfm receipt tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

runPfmReceiptTick()
setInterval(() => {
  runPfmReceiptTick()
}, PFM_RECEIPT_INTERVAL_MS)

async function runPfmBudgetTick() {
  try {
    const r = await pfmBudgetsService.evaluateBudgets({ now: new Date() })
    if ((r?.alerted ?? 0) > 0) {
      console.log(
        `[worker] pfm budgets ${formatLogTimestamp()} evaluated=${r.evaluated} alerted=${r.alerted}`,
      )
    }
  } catch (err) {
    console.error('[worker] pfm budget tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

runPfmBudgetTick()
setInterval(() => {
  runPfmBudgetTick()
}, PFM_BUDGET_INTERVAL_MS)

async function runPfmYieldTick() {
  try {
    const result = await pfmInvestmentsService.accrueYieldDue({ now: new Date() })
    if ((result?.created ?? 0) > 0) {
      console.log(
        `[worker] pfm yield ${formatLogTimestamp()} processed=${result.processed} created=${result.created}`,
      )
    }
  } catch (err) {
    console.error('[worker] pfm yield tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

runPfmYieldTick()
setInterval(() => {
  runPfmYieldTick()
}, PFM_YIELD_INTERVAL_MS)

const CHAT_EXPIRY_INTERVAL_MS = 15 * 60 * 1000
async function runChatSessionExpiryTick() {
  try {
    const result = await expireStaleGuestSessions(prisma, { supabaseAdmin: workerSupabaseAdmin })
    if ((result.closedConversations ?? 0) > 0 || (result.closedSessions ?? 0) > 0) {
      console.log(
        `[worker] chat session expiry ${formatLogTimestamp()} conversations=${result.closedConversations} sessions=${result.closedSessions}`,
      )
    }
  } catch (err) {
    console.error('[worker] chat session expiry tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

runChatSessionExpiryTick()
setInterval(() => {
  runChatSessionExpiryTick()
}, CHAT_EXPIRY_INTERVAL_MS)

const CHAT_ORPHAN_SWEEP_INTERVAL_MS = 30 * 60 * 1000
async function runChatOrphanAttachmentSweepTick() {
  try {
    const result = await sweepOrphanChatAttachments({ prisma, supabaseAdmin: workerSupabaseAdmin })
    if ((result.swept ?? 0) > 0) {
      console.log(
        `[worker] chat orphan attachment sweep ${formatLogTimestamp()} swept=${result.swept}`,
      )
    }
  } catch (err) {
    console.error('[worker] chat orphan attachment sweep tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}

runChatOrphanAttachmentSweepTick()
setInterval(() => {
  runChatOrphanAttachmentSweepTick()
}, CHAT_ORPHAN_SWEEP_INTERVAL_MS)

// Saved-message reminders that are due notify their person (claimed first, never repeated).
const chatSavedService = createChatSavedService({ prisma, notificationService: createNotificationService({ prisma }) })
async function runChatReminderTick() {
  try {
    const { sent } = await chatSavedService.processDueReminders()
    if (sent > 0) console.log(`[worker] recordatorios de chat ${formatLogTimestamp()} sent=${sent}`)
  } catch (err) {
    console.error('[worker] chat reminder tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}
setInterval(runChatReminderTick, 60 * 1000)

// Purchase approvals appear as cards in the channel a company chose, and close when decided elsewhere.
const purchaseApprovalChat = createPurchaseApprovalChatService({ prisma })
async function runPurchaseApprovalChatTick() {
  try {
    const { posted } = await purchaseApprovalChat.announcePending()
    const { closed } = await purchaseApprovalChat.closeResolved()
    if (posted || closed) console.log(`[worker] aprobaciones de compras en chat ${formatLogTimestamp()} posted=${posted} closed=${closed}`)
  } catch (err) {
    console.error('[worker] purchase approval chat tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}
setInterval(runPurchaseApprovalChatTick, 60 * 1000)

// Channels made by calls stop cluttering the sidebar after 14 inactive days.
async function runMeetingChannelArchiveTick() {
  try {
    const { archived } = await archiveInactiveMeetingChannels({ prisma })
    if (archived > 0) console.log(`[worker] canales de reuniones archivados ${formatLogTimestamp()} archived=${archived}`)
  } catch (err) {
    console.error('[worker] meeting channel archive tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  }
}
// runly.bookings: customer emails (booking_notification outbox) and expiry of
// PENDING holds past hold_expires_at, which frees their resources and seats.
const bookingsMeetings = createBookingsMeetings({ prisma })
const bookingsNotifier = createBookingsNotifier({ prisma, sendMail: (mail) => createCompanyMailer({ prisma }).sendEmail(mail), getBrand: (companyId) => createCompanyBrandService({ prisma, supabaseAdmin: workerSupabaseAdmin }).getBrandForCompany(companyId), meetings: bookingsMeetings })
const bookingsCommands = createBookingsCommandService({ prisma })
const bookingsCalendar = createBookingsCalendarProjection({ prisma })
const posBookings = createPosBookingsAdapter({ prisma })
const ticketingCommands = createTicketingCommandService({ prisma, engine: bookingsCommands })
// Boletos F6E: ticket emails (outbox; the only process that opens sealed QR secrets) and the Calendar mirror of functions.
const ticketingNotifier = createTicketingNotifier({ prisma, sendMail: (mail) => createCompanyMailer({ prisma }).sendEmail(mail), getBrand: (companyId) => createCompanyBrandService({ prisma, supabaseAdmin: workerSupabaseAdmin }).getBrandForCompany(companyId) })
const ticketingCalendar = createTicketingCalendarProjection({ prisma })
let bookingsTickRunning = false
async function runBookingsTick() {
  if (bookingsTickRunning) return
  bookingsTickRunning = true
  try {
    // Boletos: unpaid ticket holds release their quota and engine seats (before the engine's own sweep).
    const ticketHolds = await ticketingCommands.expireHolds({ limit: 200 })
    if (ticketHolds.expired) console.log(`[worker] ticketing holds ${formatLogTimestamp()} expired=${ticketHolds.expired}`)
    const holds = await bookingsCommands.expireAllHolds()
    if (holds.expired) console.log(`[worker] bookings holds ${formatLogTimestamp()} companies=${holds.companies} expired=${holds.expired}`)
    const mail = await bookingsNotifier.processDue({ limit: 25 })
    if (mail.processed) console.log(`[worker] bookings emails ${formatLogTimestamp()} processed=${mail.processed} sent=${mail.sent} retrying=${mail.retrying} failed=${mail.failed} skipped=${mail.skipped}`)
    // POS: a seated reservation whose account closed (or an appointment charged early) is completed once started.
    const closed = await posBookings.completeClosed()
    if (closed.completed) console.log(`[worker] bookings pos ${formatLogTimestamp()} completed=${closed.completed}`)
    // POS tables: open accounts hold (and keep extending) their table in the engine; closed ones release it.
    const occupancy = await posBookings.maintainOccupancy()
    if (occupancy.released || occupancy.held || occupancy.conflicts) console.log(`[worker] bookings pos tables ${formatLogTimestamp()} released=${occupancy.released} held=${occupancy.held} conflicts=${occupancy.conflicts}`)
    // Calendar mirror of everything not yet projected at its current version (expired holds included).
    const calendar = await bookingsCalendar.syncDue()
    if (calendar.processed) console.log(`[worker] bookings calendar ${formatLogTimestamp()} processed=${calendar.processed} created=${calendar.created} updated=${calendar.updated} removed=${calendar.removed} failed=${calendar.failed}`)
    // Online appointments: rooms missing, moved or to revoke (cancelled, finished, service no longer online).
    const meetings = await bookingsMeetings.syncDue()
    if (meetings.processed) console.log(`[worker] bookings meetings ${formatLogTimestamp()} ${Object.entries(meetings).map(([k, v]) => `${k}=${v}`).join(' ')}`)
    const ticketMail = await ticketingNotifier.processDue({ limit: 20 })
    if (ticketMail.processed) console.log(`[worker] ticketing emails ${formatLogTimestamp()} processed=${ticketMail.processed} sent=${ticketMail.sent} retrying=${ticketMail.retrying} failed=${ticketMail.failed} skipped=${ticketMail.skipped}`)
    const ticketCalendar = await ticketingCalendar.syncDue()
    if (ticketCalendar.processed) console.log(`[worker] ticketing calendar ${formatLogTimestamp()} ${Object.entries(ticketCalendar).map(([k, v]) => `${k}=${v}`).join(' ')}`)
    await pruneRateBuckets(prisma)
  } catch (err) {
    console.error('[worker] bookings tick failed:', err?.message ?? err)
    if (isConnectionError(err)) await reconnect()
  } finally {
    bookingsTickRunning = false
  }
}
setTimeout(runBookingsTick, 20_000)
setInterval(runBookingsTick, Number(process.env.RUNLY_BOOKINGS_TICK_MS ?? 30_000))
setTimeout(runMeetingChannelArchiveTick, 150_000)
setInterval(runMeetingChannelArchiveTick, 6 * 60 * 60 * 1000)

process.on('SIGTERM', async () => {
  await prisma.$disconnect().catch(() => {})
  process.exit(0)
})

process.on('SIGINT', async () => {
  await prisma.$disconnect().catch(() => {})
  process.exit(0)
})
