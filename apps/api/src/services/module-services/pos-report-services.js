// Scheduled POS report source. Company-wide sales per day over a relative period; costs are never included because an
// unattended run has no user whose cost permission could be checked. The period arrives through the report's `search`.
import { createPosAnalyticsService } from '../../routes/pos/pos-analytics-service.js'

const addDays = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return [d.getUTCFullYear(), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0')].join('-') }

export function periodRange(period, today) {
  if (period === 'yesterday') { const d = addDays(today, -1); return { from: d, to: d } }
  if (period === 'last30') return { from: addDays(today, -30), to: addDays(today, -1) }
  if (period === 'month') return { from: `${today.slice(0, 8)}01`, to: addDays(today, -1) < `${today.slice(0, 8)}01` ? today : addDays(today, -1) }
  return { from: addDays(today, -7), to: addDays(today, -1) }
}

export function createPosReportHandlers({ prisma, now = () => new Date() }) {
  const analytics = createPosAnalyticsService({ prisma })
  return {
    'runly.pos:sales.daily': async ({ companyId }, args) => {
      const period = ['yesterday', 'last7', 'last30', 'month'].includes(args.period) ? args.period : 'last7'
      const range = periodRange(period, now().toLocaleDateString('sv-SE'))
      const r = await analytics.sales(companyId, { ...range, group: 'day', pageSize: 100 }, { actorId: null, all: true, costs: false })
      return { total: r.total, items: r.rows.map((x) => ({ day: x.label, transactions: x.transactions, grossSales: x.grossSales, discounts: x.discounts, netSales: x.netSales, tax: x.netTax, netTotal: x.netTotal, avgTicket: x.avgTicket })) }
    },
  }
}
