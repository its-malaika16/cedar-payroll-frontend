import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronDown,
  CircleCheck,
  Flag,
  Pencil,
  Plus,
  RefreshCw,
  Scale,
  SquareArrowUp,
  Star,
  Trash2,
  User,
  UserX,
  Wallet,
} from 'lucide-react'
import { companiesApi, employeesApi, payrollApi } from '../../api'
import { useAuth } from '../../auth/AuthContext'
import { Alert, Button, Loading } from '../../components/ui'
import { BrandIcon } from '../../components/BrandIcon'
import {
  decimalHours,
  formatLongDate,
  formatPeriodEndingLabel,
  formatPeriodRange,
  formatTaxCodeWithBasis,
  fullName,
  formatDecimalHours,
  idOf,
  isEmployeeOnPayrollRun,
  money,
  moneyOrDash,
  pensionAppliesToPeriod,
  sortByEmployeeName,
} from '../../lib/format'
import { assessHourlyMinimumWage } from '../../lib/minimumWage'
import type { Company, Employee, PayrollPayLine, PayrollRecord, PayrollRun, PayrollSchedule, PayrollYearToDate } from '../../types'
import iconPerson from '../../assets/brand/icon-person.png'
import {
  asPayFrequency,
  currentPeriodIndex,
  dateKey,
  hmrcPeriodFromPayDate,
  hmrcPeriodLabel,
  parseDateKey,
  periodPayLabel,
  periodsFromSavedSchedule,
} from './scheduleWizard/payDateRules'
import { payslipProgress } from './payslipProgress'
import {
  ADDITION_ITEMS,
  DEDUCTION_LINKS,
  payBenefitItems,
  taxableAdditionsFromRecord,
  nicableAdditionsFromRecord,
  pensionableAdditionsFromRecord,
  contractualPayFromRecord,
  pensionableGrossForPayslip,
  payslipNetPay,
  payslipNetPayToDate,
  pensionAmountAddedAsNetPay,
  allowableDeductionsFromRecord,
  additionTreatmentFromRecord,
  type PayBenefitId,
} from './payslipMenus'
import { PayTypeEditor } from './PayTypeEditor'
import {
  type CustomAdditionLine,
  type CustomDeductionLine,
  emptyPayTypeDraft,
  flagsFromDraft,
  deductionFlagsFromDraft,
  flagsFromPayLine,
  isCustomDeductionLine,
  isRepeatingRepetition,
  rememberPayType,
  resolvePayTypeAmount,
  type PayTypeDraft,
  type PayTypeKind,
} from './payTypes'
import { payrollListPathFromRun, payslipReturnPath } from './payrollNavigation'
import {
  entryFromDraft,
  hasPayType,
  isCustomCompanyPayType,
  resolveCompanyPayTypes,
  type CompanyPayTypeEntry,
} from './companyPayTypes'
import { CreateSendMenu, toolbarBtn } from './CreateSendMenu'
import { PayrollMoreMenu, payrollMoreMenuItem } from './PayrollMoreMenu'
import { PayrollSchedulesMenu } from './PayrollSchedulesMenu'
import { PayslipPeriodSwitcher, findRunForPeriod, runScheduleId } from './PayslipPeriodSwitcher'

const inputClass =
  'h-[35px] rounded-[6px] border-[0.5px] border-[#d9d9d9] bg-white px-3 text-xs text-navy outline-none'

const floatingMenuPanel =
  'fixed z-[80] overflow-y-auto rounded-[8px] border-[0.5px] border-[#d9d9d9] bg-white py-1 shadow-lg'

function asRecord(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) return (value[0] as Record<string, unknown>) ?? {}
  return (value as Record<string, unknown>) ?? {}
}

function str(value: unknown) {
  return value == null ? '' : String(value)
}

function asNumbers(value: unknown): number[] {
  if (Array.isArray(value)) {
    return value.map(Number).filter((item) => !Number.isNaN(item))
  }
  if (typeof value === 'string' && value.trim()) {
    try {
      return asNumbers(JSON.parse(value))
    } catch {
      const n = Number(value)
      return Number.isNaN(n) ? [] : [n]
    }
  }
  const n = Number(value)
  return value == null || value === '' || Number.isNaN(n) ? [] : [n]
}

function firstPositiveRate(...values: unknown[]): string | null {
  for (const value of values) {
    const found = asNumbers(value).find((item) => item > 0)
    if (found != null) return found.toFixed(2)
  }
  return null
}

function uniqueRates(...values: unknown[]): string[] {
  const numbers: number[] = []
  for (const value of values) numbers.push(...asNumbers(value))
  return [...new Set(numbers.filter((item) => item > 0).map((item) => item.toFixed(2)))]
}

function ratePercent(value: unknown, fallback: number) {
  const n = Number(value)
  if (value == null || value === '' || Number.isNaN(n)) return fallback
  return n <= 1 ? n * 100 : n
}

function formatRate(value: number, unit: string) {
  return `£${value.toFixed(2)} ${unit}`
}

function moneyInput(value: unknown) {
  const n = Number(value)
  return Number.isNaN(n) ? '0.00' : n.toFixed(2)
}

type ExtraPay = {
  id: string
  kind: 'daily' | 'monthly' | 'benefit'
  label?: string
  qty: string
  rate: string
  amount: string
}

function emptyMonthlyPay(label?: string): ExtraPay {
  return { id: `monthly-${Date.now()}`, kind: 'monthly', label, qty: '', rate: '', amount: '' }
}

function emptyDailyPay(rate = ''): ExtraPay {
  return { id: `daily-${Date.now()}`, kind: 'daily', qty: '', rate, amount: '' }
}

type TypicalPayBasis = 'ANNUAL' | 'DAILY' | 'HOURLY'

function typicalPayBasis(value: unknown): TypicalPayBasis {
  const key = String(value ?? '').toUpperCase()
  if (key.includes('HOUR')) return 'HOURLY'
  if (key.includes('DAIL')) return 'DAILY'
  return 'ANNUAL'
}

function periodsForPayLabel(label: string, frequency?: string | null) {
  const text = label.trim().toLowerCase()
  if (text.startsWith('week')) return 52
  if (text.startsWith('fortnight')) return 26
  if (text.startsWith('4-week') || text.startsWith('four')) return 13
  if (text.startsWith('month')) return 12
  if (text.startsWith('quarter')) return 4
  if (text.startsWith('year')) return 1
  const key = String(frequency ?? '').toUpperCase()
  if (key === 'WEEKLY') return 52
  if (key === 'FORTNIGHTLY') return 26
  if (key === 'FOUR_WEEKLY') return 13
  if (key === 'QUARTERLY') return 4
  if (key === 'YEARLY') return 1
  return 12
}

const REVERSE_TARGETS = [
  { id: 'net_pay', label: 'Net pay' },
  { id: 'take_home_pay', label: 'Take home pay' },
  { id: 'cost_to_employer', label: 'Cost to employer' },
] as const

type ReverseTarget = (typeof REVERSE_TARGETS)[number]['id']

const mappedAdditionFields = new Set(
  ADDITION_ITEMS.filter((item) => item.field).map((item) => item.label),
)

function storedPayLines(record: PayrollRecord) {
  return (record.pay_lines ?? []).filter(
    (line): line is PayrollPayLine & { kind: ExtraPay['kind'] } =>
      (line.kind === 'daily' || line.kind === 'monthly' || line.kind === 'benefit') &&
      !(
        String(line.id ?? '').startsWith('leave-pay-') &&
        /sick|ssp|maternity|smp|paternity|spp|parental|parenting|shpp/i.test(String(line.label ?? ''))
      ),
  )
}

function mapStoredPayLine(line: PayrollPayLine & { kind: ExtraPay['kind'] }): ExtraPay {
  return {
    id: line.id,
    kind: line.kind,
    label: line.label,
    qty: line.qty && Number(line.qty) ? String(line.qty) : '',
    rate: line.rate && Number(line.rate) ? Number(line.rate).toFixed(2) : '',
    amount: Number(line.amount ?? 0) ? Number(line.amount).toFixed(2) : '',
  }
}

/** Blank monthly row the old default inserted before a pay basis was chosen. */
function untouchedMonthlyLine(lines: Array<PayrollPayLine & { kind: ExtraPay['kind'] }>) {
  return (
    lines.length === 1 &&
    lines[0].kind === 'monthly' &&
    !Number(lines[0].amount) &&
    !Number(lines[0].qty) &&
    !Number(lines[0].rate)
  )
}

function openingPayLines(
  record: PayrollRecord,
  basis: TypicalPayBasis,
  companyReady: boolean,
  periodLabel: string,
  dailyRate: string,
): { showHourly: boolean; lines: ExtraPay[] } | null {
  const hasHours = Number(record.total_hours ?? 0) > 0
  const stored = storedPayLines(record)
  const needsDefault =
    !hasHours && (stored.length === 0 || (untouchedMonthlyLine(stored) && basis !== 'ANNUAL'))
  if (needsDefault && !companyReady) return null
  if (needsDefault && basis === 'HOURLY') return { showHourly: true, lines: [] }
  if (needsDefault && basis === 'DAILY') return { showHourly: false, lines: [emptyDailyPay(dailyRate)] }
  if (needsDefault) return { showHourly: false, lines: [emptyMonthlyPay(periodLabel)] }
  return {
    showHourly: hasHours,
    lines: stored
      .map(mapStoredPayLine)
      .filter((line) => !hasHours || line.kind !== 'monthly' || Number(line.amount) > 0),
  }
}

function additionLinesFromRecord(record: PayrollRecord) {
  return (record.pay_lines ?? []).filter((line) => line.kind === 'addition')
}

function isOvertimeAddition(row: { id?: string; name: string }) {
  return row.id === 'timesheet-overtime' || /^overtime$/i.test(row.name.trim())
}

function isHourlyAddition(row: { id?: string; name: string; qty?: number; rate?: number }) {
  return isOvertimeAddition(row) || Number(row.qty) > 0 || Number(row.rate) > 0
}

function MenuItem({
  children,
  icon,
  onClick,
  tone = 'navy',
}: {
  children: ReactNode
  icon?: ReactNode
  onClick?: () => void
  tone?: 'navy' | 'blue'
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium hover:bg-cream ${
        tone === 'blue' ? 'text-[#3276ca]' : 'text-navy'
      }`}
    >
      {icon}
      <span>{children}</span>
    </button>
  )
}

function MenuDivider() {
  return <div className="my-0.5 border-t border-[#d9d9d9]" />
}

function AddToggle({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button type="button" className="mt-3 text-xs font-medium text-[#4289e4] underline" onClick={onClick}>
      Add {open ? '▴' : '▾'}
    </button>
  )
}

function PortalMenu({
  open,
  width,
  className,
  preferUp,
  trigger,
  children,
}: {
  open: boolean
  width: number
  className?: string
  preferUp?: boolean
  trigger: ReactNode
  children: ReactNode
}) {
  const triggerRef = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties | null>(null)

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      setStyle(null)
      return
    }
    const rect = triggerRef.current.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom
    const spaceAbove = rect.top
    const openUp = preferUp || spaceBelow < 280 || spaceBelow < spaceAbove
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
    const maxHeight = Math.max(160, (openUp ? spaceAbove : spaceBelow) - 16)
    setStyle({
      left,
      width,
      maxHeight,
      ...(openUp ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
    })
  }, [open, width, preferUp])

  return (
    <div ref={triggerRef} className="relative" data-menu>
      {trigger}
      {open && style
        ? createPortal(
            <div data-menu className={`${floatingMenuPanel} ${className ?? ''}`} style={style}>
              {children}
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}

function ArrowIcon() {
  return (
    <span className="flex size-3.5 shrink-0 items-center justify-center rounded-[2px] border border-navy text-navy">
      <SquareArrowUp size={9} strokeWidth={2.6} />
    </span>
  )
}

export function PayrollRecordPage() {
  const { runId = '', recordId = '' } = useParams()
  const { companyId, companies } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const [reverseLine, setReverseLine] = useState<ExtraPay | null>(null)
  const [reverseTarget, setReverseTarget] = useState<ReverseTarget>('net_pay')
  const [reverseAmount, setReverseAmount] = useState('')
  const [reverseResult, setReverseResult] = useState<number | null>(null)
  const [reverseBusy, setReverseBusy] = useState(false)
  const [periodTab, setPeriodTab] = useState<'period' | 'ytd'>('period')
  const [ytdOpen, setYtdOpen] = useState({
    thisEmployment: true,
    previousEmployment: true,
    combined: true,
  })
  const [hours, setHours] = useState('')
  const [rate, setRate] = useState('')
  const [showHourlyPay, setShowHourlyPay] = useState(false)
  const hourlyAddedRef = useRef(false)
  const [employeeNotes, setEmployeeNotes] = useState('')
  const [employerNotes, setEmployerNotes] = useState('')
  const [showEmployeeNotes, setShowEmployeeNotes] = useState(false)
  const [showEmployerNotes, setShowEmployerNotes] = useState(false)
  const [extraPay, setExtraPay] = useState<ExtraPay[]>([])
  const [visibleAdditions, setVisibleAdditions] = useState<string[]>([])
  const [additionAmounts, setAdditionAmounts] = useState<Record<string, string>>({})
  const [visibleDeductions, setVisibleDeductions] = useState<string[]>([])
  const [deductionAmounts, setDeductionAmounts] = useState<Record<string, string>>({})
  const [typeEditor, setTypeEditor] = useState<PayTypeKind | null>(null)
  const [typeDraft, setTypeDraft] = useState<PayTypeDraft>(emptyPayTypeDraft)
  const [typeError, setTypeError] = useState<string | null>(null)
  const [payslipTypeEdit, setPayslipTypeEdit] = useState(false)
  const [editingPayslipName, setEditingPayslipName] = useState<string | null>(null)
  const [customAdditions, setCustomAdditions] = useState<CustomAdditionLine[]>([])
  const [suppressedRepeating, setSuppressedRepeating] = useState<string[]>([])
  const [customDeductions, setCustomDeductions] = useState<CustomDeductionLine[]>([])
  const [suppressedRepeatingDeductions, setSuppressedRepeatingDeductions] = useState<string[]>([])
  const [leaveAmount, setLeaveAmount] = useState('')
  const [ratePrompt, setRatePrompt] = useState<{ kind: 'hourly' | 'daily'; value: string } | null>(null)
  const skipHydrate = useRef(false)
  const calcTimer = useRef(0)
  const calcSeq = useRef(0)
  const [calculating, setCalculating] = useState(false)
  const [switchingPeriod, setSwitchingPeriod] = useState(false)

  const runQuery = useQuery({
    queryKey: ['payroll-run', companyId, runId],
    queryFn: () => payrollApi.getRun(companyId!, runId),
    enabled: Boolean(companyId && runId),
  })
  const recordQuery = useQuery({
    queryKey: ['payroll-record', companyId, runId, recordId],
    queryFn: () => payrollApi.getRecord(companyId!, runId, recordId),
    enabled: Boolean(companyId && runId && recordId),
  })
  const schedulesQuery = useQuery({
    queryKey: ['schedules', companyId],
    queryFn: () => payrollApi.schedules(companyId!),
    enabled: Boolean(companyId),
  })
  const runsQuery = useQuery({
    queryKey: ['payroll-runs', companyId],
    queryFn: () => payrollApi.runs(companyId!),
    enabled: Boolean(companyId),
  })

  const run = runQuery.data?.data as PayrollRun | undefined
  const record = recordQuery.data?.data as PayrollRecord | undefined
  const employeeId = record?.employee_id ? String(record.employee_id) : ''
  const scheduleList = ((schedulesQuery.data?.data ?? []) as PayrollSchedule[]).filter(
    (schedule) => schedule.is_active !== false,
  )
  const runList = (runsQuery.data?.data ?? []) as PayrollRun[]
  const currentScheduleId = run ? runScheduleId(run) : ''
  const currentPeriodKey = run?.period_number != null ? String(run.period_number) : ''

  const employeeQuery = useQuery({
    queryKey: ['employee', companyId, employeeId],
    queryFn: () => employeesApi.get(companyId!, employeeId),
    enabled: Boolean(companyId && employeeId),
  })
  const companyQuery = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => companiesApi.get(companyId!),
    enabled: Boolean(companyId),
  })
  const payCatalog = useMemo(
    () =>
      resolveCompanyPayTypes(
        (companyQuery.data?.data as Company | undefined)?.employer_defaults,
      ),
    [companyQuery.data],
  )
  const additionMenu = payCatalog.additions
  const deductionMenu = payCatalog.deductions

  const employee = (employeeQuery.data?.data as Employee | undefined) ?? record?.employees
  const records = sortByEmployeeName(
    ((run?.payroll_records ?? []) as PayrollRecord[]).filter((item) =>
      isEmployeeOnPayrollRun(item.employees, run),
    ),
  )
  const sidebarRecords = records.length > 0 ? records : record ? [record] : []
  const runLocked = ['LOCKED', 'COMPLETED'].includes((run?.status ?? '').toUpperCase())
  const runFullyLocked = (run?.status ?? '').toUpperCase() === 'LOCKED'
  const recordFinalised = (record?.status ?? '').toUpperCase() === 'FINALISED'
  const locked = runLocked || recordFinalised
  const companyName = companies.find((company) => company.id === companyId)?.name ?? 'Company Name'

  useEffect(() => {
    setExtraPay([])
    hourlyAddedRef.current = false
    setShowHourlyPay(false)
    setVisibleDeductions([])
    setDeductionAmounts({})
    setCustomAdditions([])
    setSuppressedRepeating([])
    setCustomDeductions([])
    setSuppressedRepeatingDeductions([])
    setOpenMenu(null)
    setTypeEditor(null)
    setTypeError(null)
    setRatePrompt(null)
    skipHydrate.current = false
    window.clearTimeout(calcTimer.current)
  }, [recordId])

  useEffect(() => {
    if (!record) return
    if (skipHydrate.current) {
      skipHydrate.current = false
      return
    }
    const hasHours = Number(record.total_hours ?? 0) > 0
    setHours(hasHours ? formatDecimalHours(Number(record.total_hours)) : '')
    const hourlyFromEmployee = firstPositiveRate(
      asRecord(employee?.employment_details).basic_rate_per_hour,
      asRecord(employee?.employment_details).extra_hourly_rates,
    )
    setRate(
      Number(record.wage_per_hour ?? 0)
        ? str(record.wage_per_hour)
        : hourlyFromEmployee ?? '',
    )
    const basis = typicalPayBasis(
      (companyQuery.data?.data as Company | undefined)?.employer_defaults?.typical_pay_basis,
    )
    const opened = openingPayLines(
      record,
      basis,
      companyQuery.isFetched,
      periodPayLabel(run?.pay_frequency),
      firstPositiveRate(
        asRecord(employee?.employment_details).daily_rate,
        asRecord(employee?.employment_details).extra_daily_rates,
      ) ?? '',
    )
    if (opened?.showHourly) {
      hourlyAddedRef.current = false
      setShowHourlyPay(true)
    } else if (!hourlyAddedRef.current) {
      setShowHourlyPay(false)
    }
    if (opened) setExtraPay(opened.lines)
    setEmployeeNotes(record.employee_notes ?? '')
    setEmployerNotes(record.employer_notes ?? '')
    setShowEmployeeNotes(Boolean(record.employee_notes))
    setShowEmployerNotes(Boolean(record.employer_notes))
    setLeaveAmount(moneyInput(record.unpaid_leave_deduction))
    const fromRecord = ADDITION_ITEMS.filter(
      (item) => item.field && Number(record[item.field] ?? 0) !== 0,
    )
    const storedAdditions = additionLinesFromRecord(record)
    const unmappedStored = storedAdditions.filter((line) => !mappedAdditionFields.has(line.label ?? ''))
    const mappedStoredLabels = storedAdditions
      .map((line) => line.label)
      .filter((label): label is string => typeof label === 'string' && mappedAdditionFields.has(label))
    setVisibleAdditions([
      ...fromRecord.map((item) => item.label),
      ...mappedStoredLabels.filter((label) => !fromRecord.some((item) => item.label === label)),
    ])
    setAdditionAmounts({
      ...Object.fromEntries(fromRecord.map((item) => [item.label, moneyInput(record[item.field!])])),
      ...Object.fromEntries(
        storedAdditions
          .filter((line) => line.label && mappedAdditionFields.has(line.label))
          .map((line) => [line.label!, moneyInput(line.amount)]),
      ),
    })
    const hourlyRate = Number(record.wage_per_hour ?? 0)
    setCustomAdditions(
      unmappedStored.map((line) => {
        const amount = Number(line.amount) || 0
        const overtime = isOvertimeAddition({ id: line.id, name: line.label || 'Addition' })
        let qty = Number(line.qty) || 0
        let rate = Number(line.rate) || 0
        if (overtime && amount > 0) {
          if (rate <= 0 && hourlyRate > 0) rate = Math.round(hourlyRate * 1.5 * 100) / 100
          if (qty <= 0 && rate > 0) qty = Math.round((amount / rate) * 100) / 100
        } else if (qty <= 0 && rate > 0 && amount > 0) {
          qty = Math.round((amount / rate) * 100) / 100
        }
        return {
          id: line.id,
          name: line.label || 'Addition',
          amount: moneyInput(line.amount),
          qty: qty > 0 ? qty : undefined,
          qtyText: qty > 0 ? formatDecimalHours(qty) : undefined,
          rate: rate > 0 ? rate : undefined,
          calculationMethod: line.calculationMethod,
          repetition: line.repetition ?? 'Include in this period only',
          ...flagsFromPayLine(line),
        }
      }),
    )
    setSuppressedRepeating(
      (record.pay_lines ?? []).flatMap((line) =>
        line.kind === 'meta' ? (line.suppressed ?? []).map((item) => item.trim().toLowerCase()) : [],
      ),
    )
    setSuppressedRepeatingDeductions(
      (record.pay_lines ?? []).flatMap((line) =>
        line.kind === 'meta'
          ? (line.suppressedDeductions ?? []).map((item) => item.trim().toLowerCase())
          : [],
      ),
    )
    const storedDeductions = record.deduction_lines ?? []
    const customStoredDeductions = storedDeductions.filter((line) => isCustomDeductionLine(line))
    const builtInStoredDeductions = storedDeductions.filter((line) => !isCustomDeductionLine(line))
    setCustomDeductions(
      customStoredDeductions.map((line) => ({
        name: line.label || 'Deduction',
        amount: moneyInput(line.amount),
        calculationMethod: line.calculationMethod,
        repetition: line.repetition ?? 'Include in this period only',
        ...flagsFromPayLine(line),
      })),
    )
    setVisibleDeductions(builtInStoredDeductions.map((line) => line.label))
    setDeductionAmounts(
      Object.fromEntries(builtInStoredDeductions.map((line) => [line.label, moneyInput(line.amount)])),
    )
    if (!locked && opened) queueCalculate()
  }, [recordQuery.dataUpdatedAt, companyQuery.isFetched, employeeQuery.isSuccess])

  const latestRef = useRef({
    extraPay,
    hours,
    rate,
    customAdditions,
    suppressedRepeating,
    customDeductions,
    suppressedRepeatingDeductions,
    visibleAdditions,
    additionAmounts,
    visibleDeductions,
    deductionAmounts,
    leaveAmount,
    employeeNotes,
    employerNotes,
  })
  latestRef.current = {
    extraPay,
    hours,
    rate,
    customAdditions,
    suppressedRepeating,
    customDeductions,
    suppressedRepeatingDeductions,
    visibleAdditions,
    additionAmounts,
    visibleDeductions,
    deductionAmounts,
    leaveAmount,
    employeeNotes,
    employerNotes,
  }

  useEffect(() => {
    return () => window.clearTimeout(calcTimer.current)
  }, [])

  useEffect(() => {
    function onPointer(event: MouseEvent) {
      if (!(event.target as HTMLElement).closest('[data-menu]')) {
        setOpenMenu(null)
      }
    }
    document.addEventListener('mousedown', onPointer)
    return () => document.removeEventListener('mousedown', onPointer)
  }, [])

  const name = fullName(employee?.first_name, employee?.last_name)
  const tax = asRecord(employee?.employee_tax_details)
  const employment = asRecord(employee?.employment_details)
  const pension = asRecord(employee?.employee_pension_details)
  const hasBank = Boolean(employee?.bank_details?.length)
  const payTotal = decimalHours(hours) * Number(rate || 0)
  const minWageWarning = useMemo(() => {
    if (!showHourlyPay && !(Number(record?.wage_per_hour ?? 0) > 0)) return null
    return assessHourlyMinimumWage({
      dateOfBirth: employee?.dob,
      profile: String(employment.min_wage_profile ?? ''),
      payDate: run?.pay_date,
      periodStart: run?.period_start_date,
      hourlyRate: rate || record?.wage_per_hour,
    }).warning
  }, [
    showHourlyPay,
    record?.wage_per_hour,
    employee?.dob,
    employment.min_wage_profile,
    run?.period_start_date,
    run?.pay_date,
    rate,
  ])
  const statutoryItems = [
    ['Statutory sick pay (SSP)', record?.ssp],
    ['Statutory maternity pay (SMP)', record?.smp],
    ['Statutory paternity pay (SPP)', record?.spp],
    ['Statutory adoption pay (SAP)', record?.sap],
    ['Statutory shared parental pay (ShPP)', record?.shpp],
    ['Statutory parental bereavement pay (SPBP)', record?.spbp],
    ['Statutory neonatal care pay (SNCP)', record?.sncp],
  ].filter(([, value]) => Number(value ?? 0) > 0)

  const leaveSummary = (record?.calendar_leave_summary ?? {}) as Record<string, unknown>
  const leaveAmounts = (leaveSummary.amounts ?? {}) as Record<string, number>
  const paidLeaveItems = (
    Array.isArray(leaveSummary.paid_items) ? leaveSummary.paid_items : []
  ).filter((item) => {
    const type = String((item as { leave_type?: string }).leave_type ?? '').toLowerCase()
    return !/sick|ssp|maternity|smp|paternity|spp|parental|parenting|shpp/.test(type)
  }) as Array<{ leave_type?: string; days?: number; per_day?: number; amount?: number }>
  const hasPaidAnnual = paidLeaveItems.some((item) =>
    /annual|holiday/i.test(String(item.leave_type ?? '')),
  )
  const leaveLines = (
    [
      ...(hasPaidAnnual
        ? []
        : ([['Annual leave', leaveSummary.annual, leaveAmounts.annual, 'Paid — already in basic pay']] as Array<
            [string, unknown, unknown, string]
          >)),
      ...paidLeaveItems.map(
        (item) =>
          [
            item.leave_type || 'Paid leave',
            item.days,
            item.amount,
            `£${Number(item.per_day ?? 0).toFixed(2)} per day`,
          ] as [string, unknown, unknown, string],
      ),
      ['Unpaid leave', leaveSummary.unpaid, leaveAmounts.unpaid, 'Deducted from basic pay'],
      ['Sick leave', leaveSummary.sick, null, 'Paid under Statutory Pay'],
      ['Maternity leave', leaveSummary.maternity, null, 'Paid under Statutory Pay'],
      ['Paternity leave', leaveSummary.paternity, null, 'Paid under Statutory Pay'],
      ['Absent', leaveSummary.absent, leaveAmounts.absent, 'Deducted from basic pay'],
      ['On strike', leaveSummary.on_strike, leaveAmounts.on_strike, 'Deducted from basic pay'],
      ['Parenting leave', leaveSummary.parenting, leaveAmounts.parenting, 'Paid — already in basic pay'],
      ['Custom leave', leaveSummary.custom, leaveAmounts.custom, 'Deducted from basic pay'],
    ] as Array<[string, unknown, unknown, string]>
  ).filter(([, days]) => Number(days ?? 0) > 0)

  const savedHourlyRate = firstPositiveRate(
    employment.basic_rate_per_hour,
    employment.extra_hourly_rates,
  )
  const savedDailyRate = firstPositiveRate(employment.daily_rate, employment.extra_daily_rates)
  useEffect(() => {
    if (savedHourlyRate) {
      setRate((current) => (current.trim() ? current : savedHourlyRate))
    }
    if (!savedDailyRate) return
    setExtraPay((current) => {
      let changed = false
      const next = current.map((line) => {
        if (line.kind !== 'daily' || line.rate) return line
        changed = true
        return { ...line, rate: savedDailyRate }
      })
      if (!changed) return current
      latestRef.current = { ...latestRef.current, extraPay: next }
      return next
    })
  }, [savedHourlyRate, savedDailyRate, recordId])
  const rateOptions = useMemo(
    () =>
      uniqueRates(
        employment.basic_rate_per_hour,
        employment.extra_hourly_rates,
        record?.wage_per_hour,
        rate,
      ),
    [employment.basic_rate_per_hour, employment.extra_hourly_rates, record?.wage_per_hour, rate],
  )

  const dailyRateOptions = useMemo(
    () => uniqueRates(employment.daily_rate, employment.extra_daily_rates),
    [employment.daily_rate, employment.extra_daily_rates],
  )

  const pensionEnrolled = pensionAppliesToPeriod(
    pension,
    run?.period_end_date ?? record?.pay_date,
  )
  const summaryRows = useMemo(() => {
    if (!record) return [] as Array<readonly [string, unknown]>
    const additions = additionTreatmentFromRecord(record)
    const taxableAdditions = taxableAdditionsFromRecord(record)
    const nicableAdditions = nicableAdditionsFromRecord(record)
    const pensionableAdditions = pensionableAdditionsFromRecord(record)
    const deductions = allowableDeductionsFromRecord(record)
    const rows: Array<readonly [string, unknown]> = [['Pay', contractualPayFromRecord(record)]]
    if (taxableAdditions > 0) {
      rows.push(['Taxable additions', taxableAdditions])
    }
    if (deductions.taxAllowable > 0) {
      rows.push(['Tax allowable deductions', deductions.taxAllowable])
    }
    rows.push(['Taxable gross', record.taxable_gross], ['Tax', record.tax])
    if (nicableAdditions > 0) {
      rows.push(['NIC-able additions', nicableAdditions])
    }
    if (deductions.nicAllowable > 0) {
      rows.push(['NIC allowable deductions', deductions.nicAllowable])
    }
    rows.push(
      ['NIC-able gross', record.nicable_gross],
      ['Employee NIC', record.employee_nic],
      ['Employer NIC', record.employer_nic],
    )
    if (Number(record.student_loan ?? 0) > 0) {
      rows.push(['Student loan', record.student_loan])
    }
    if (Number(record.postgraduate_loan ?? 0) > 0) {
      rows.push(['Postgraduate loan', record.postgraduate_loan])
    }
    rows.push(['Net pay', payslipNetPay(record)])
    const employeePension = Number(record.employee_pension ?? 0)
    const pensionAddedBack = pensionAmountAddedAsNetPay(
      Number(record.non_tax_non_nic_additions ?? 0),
      employeePension,
    )
    const additionsToNet =
      Number(record.non_tax_non_nic_additions ?? 0) +
      Number(record.night_allowance ?? 0) +
      additions.netPay -
      pensionAddedBack
    if (additionsToNet > 0) {
      rows.push(['Additions to net pay', additionsToNet])
    }
    if (pensionEnrolled) {
      if (pensionableAdditions > 0) {
        rows.push(['Pension-able additions', pensionableAdditions])
      }
      if (deductions.pensionAllowable > 0) {
        rows.push(['Pension allowable deductions', deductions.pensionAllowable])
      }
      rows.push(
        ['Pension-able gross', pensionableGrossForPayslip(record)],
        ['Employee pension', record.employee_pension],
        ['Employer pension', record.employer_pension],
      )
    }
    const storedTakeHome = Number(record.take_home_pay ?? 0)
    rows.push(
      [
        'Take-home pay',
        pensionAddedBack > 0
          ? Math.round((storedTakeHome - pensionAddedBack + Number.EPSILON) * 100) / 100
          : record.take_home_pay,
      ],
      ['Cost to employer', record.cost_to_employer],
    )
    return rows
  }, [pensionEnrolled, record])

  const ytdSections = useMemo(() => {
    const amount = (value: unknown) => {
      const number = Number(value ?? 0)
      return Number.isFinite(number) ? number : 0
    }
    const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
    const ytd = record?.year_to_date
    const thisEmployment = ytd?.this_employment ?? ytd
    const starter = employee?.starters_leavers?.[0]
    const previousTaxable =
      ytd?.previous_employment?.taxable_gross ?? starter?.previous_gross_taxable_pay ?? 0
    const previousTax = ytd?.previous_employment?.tax ?? starter?.previous_gross_tax ?? 0
    const combined = {
      ...thisEmployment,
      taxable_gross: roundMoney(amount(thisEmployment?.taxable_gross) + amount(previousTaxable)),
      tax: roundMoney(amount(thisEmployment?.tax) + amount(previousTax)),
    }
    const combinedForNet = {
      ...thisEmployment,
      night_allowance: thisEmployment?.night_allowance,
      employee_pension: thisEmployment?.employee_pension,
      take_home_pay: thisEmployment?.take_home_pay,
    }

    function groupsFor(source: PayrollYearToDate | null | undefined, netSource = source) {
      return [
        [
          ['Taxable gross to date', source?.taxable_gross],
          ['Tax to date', source?.tax],
        ],
        [
          ['NIC-able gross to date', source?.nicable_gross],
          ['Employee NIC to date', source?.employee_nic],
          ['Employer NIC to date', source?.employer_nic],
          ['Student Loan to date', source?.student_loan],
        ],
        [
          ['Pension-able gross to date', source?.pensionable_gross],
          ['Employee pension to date', source?.employee_pension],
          ['Employer pension to date', source?.employer_pension],
        ],
        [['Net pay to date', payslipNetPayToDate(netSource)]],
        [
          ['Take-home pay to date', source?.take_home_pay],
          ['Cost to employer to date', source?.cost_to_employer],
        ],
      ] as Array<Array<readonly [string, unknown]>>
    }

    return [
      {
        id: 'thisEmployment' as const,
        title: 'This employment',
        groups: groupsFor(thisEmployment),
      },
      {
        id: 'previousEmployment' as const,
        title: 'Previous employment',
        groups: [
          [
            ['Taxable gross', previousTaxable],
            ['Tax', previousTax],
          ],
        ] as Array<Array<readonly [string, unknown]>>,
      },
      {
        id: 'combined' as const,
        title: 'Combined',
        groups: groupsFor(combined, combinedForNet),
      },
    ]
  }, [employee?.starters_leavers, record?.year_to_date])

  function toggleMenu(id: string) {
    if (locked) return
    setOpenMenu((current) => (current === id ? null : id))
  }

  async function act(fn: () => Promise<{ message: string }>) {
    setError(null)
    try {
      const result = await fn()
      setMessage(result.message)
      await queryClient.invalidateQueries({ queryKey: ['payroll-run', companyId, runId] })
      await queryClient.invalidateQueries({ queryKey: ['payroll-record', companyId, runId, recordId] })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed')
    }
  }

  async function markCurrentDone() {
    if (recordFinalised) {
      setMessage('This payslip is already marked as done.')
      return
    }
    await act(async () => {
      const result = await payrollApi.finaliseRecord(companyId!, runId, recordId)
      await queryClient.invalidateQueries({ queryKey: ['rti', companyId] })
      return result
    })
  }

  async function openEmployeePeriod(nextScheduleId: string, nextPeriodKey: string) {
    if (!companyId || !employeeId) return
    if (nextScheduleId === currentScheduleId && nextPeriodKey === currentPeriodKey) return
    const schedule = scheduleList.find((item) => idOf(item) === nextScheduleId)
    if (!schedule) {
      setError('Select a pay schedule first')
      return
    }
    const periods = periodsFromSavedSchedule(schedule).periods
    const period = periods.find((item) => String(item.number) === nextPeriodKey)
    if (!period) {
      setError('That pay period is not available on this schedule')
      return
    }
    setSwitchingPeriod(true)
    setError(null)
    try {
      let target = findRunForPeriod(runList, nextScheduleId, nextPeriodKey, period.start)
      let targetRunId = target ? idOf(target) : ''
      if (!targetRunId) {
        const frequency = asPayFrequency(schedule.pay_frequency)
        const taxPeriod = hmrcPeriodFromPayDate(period.payDate, frequency)
        const created = await payrollApi.createRun(companyId, {
          schedule_id: nextScheduleId,
          tax_year_start: taxPeriod.taxYear,
          tax_year_end: taxPeriod.taxYear + 1,
          period_number: period.number,
          period_start_date: dateKey(period.start),
          period_end_date: dateKey(period.end),
          pay_date: dateKey(period.payDate),
          tax_week: taxPeriod.taxWeek ?? undefined,
          tax_month: taxPeriod.taxMonth ?? undefined,
        })
        targetRunId = idOf(created.data)
        if (targetRunId) {
          await payrollApi.generateRecords(companyId, targetRunId)
        }
      }
      if (!targetRunId) throw new Error('Could not open that pay period')
      let detail = await payrollApi.getRun(companyId, targetRunId)
      let records = ((detail.data as PayrollRun).payroll_records ?? []) as PayrollRecord[]
      let match = records.find((item) => String(item.employee_id) === employeeId)
      const runStatus = String((detail.data as PayrollRun).status ?? '').toUpperCase()
      if (!match && runStatus !== 'LOCKED' && runStatus !== 'COMPLETED') {
        await payrollApi.generateRecords(companyId, targetRunId)
        detail = await payrollApi.getRun(companyId, targetRunId)
        records = ((detail.data as PayrollRun).payroll_records ?? []) as PayrollRecord[]
        match = records.find((item) => String(item.employee_id) === employeeId)
      }
      if (!match) {
        throw new Error('This employee is not on that pay schedule for the selected period')
      }
      await queryClient.invalidateQueries({ queryKey: ['payroll-runs', companyId] })
      navigate(`/payroll/runs/${targetRunId}/records/${idOf(match)}`, {
        state: location.state,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open that pay period')
    } finally {
      setSwitchingPeriod(false)
    }
  }

  function changeEmployeeSchedule(nextScheduleId: string) {
    const schedule = scheduleList.find((item) => idOf(item) === nextScheduleId)
    if (!schedule) return
    const periods = periodsFromSavedSchedule(schedule).periods
    const current = periods[currentPeriodIndex(periods)]
    void openEmployeePeriod(nextScheduleId, current ? String(current.number) : '')
  }

  async function patchRecord(body: Record<string, unknown>, silent = true) {
    if (!companyId || locked) return
    if (silent) {
      setError(null)
      skipHydrate.current = true
      try {
        const result = await payrollApi.updateRecord(companyId, runId, recordId, {
          ...body,
          recalculate: body.recalculate !== false,
        })
        queryClient.setQueryData(['payroll-record', companyId, runId, recordId], result)
      } catch (err) {
        skipHydrate.current = false
        setError(err instanceof Error ? err.message : 'Could not save payslip inputs')
      }
      return
    }
    await act(() => payrollApi.updateRecord(companyId, runId, recordId, { ...body, recalculate: true }))
  }

  function mappedAdditionPayload(
    visible = visibleAdditions,
    amounts = additionAmounts,
  ) {
    const body: Record<string, number> = {}
    for (const item of ADDITION_ITEMS) {
      if (!item.field) continue
      body[item.field] = visible.includes(item.label) ? Number(amounts[item.label] || 0) : 0
    }
    return body
  }

  async function persistAndCalculate() {
    if (!companyId || locked) return false
    const seq = ++calcSeq.current
    const form = latestRef.current
    setCalculating(true)
    setError(null)
    skipHydrate.current = true
    try {
      const leave = Number(form.leaveAmount)
      const hoursWorked = form.hours === '' ? undefined : decimalHours(form.hours)
      const basis = typicalPayBasis(
        (companyQuery.data?.data as Company | undefined)?.employer_defaults?.typical_pay_basis,
      )
      const hasPeriodAmount = form.extraPay.some(
        (line) => line.kind === 'monthly' && Number(line.amount) > 0,
      )
      const result = await payrollApi.updateRecord(companyId, runId, recordId, {
        total_hours: hoursWorked,
        wage_per_hour: form.rate === '' ? undefined : Number(form.rate),
        ...((hoursWorked && hoursWorked > 0) ||
        ((basis === 'HOURLY' || basis === 'DAILY') && !hasPeriodAmount)
          ? { pay_basis: 'HOURLY' }
          : {}),
        pay_lines: payLinesPayload(
          form.extraPay,
          form.customAdditions,
          form.visibleAdditions,
          form.additionAmounts,
          form.suppressedRepeating,
          form.suppressedRepeatingDeductions,
        ),
        deduction_lines: deductionLinesPayload(
          form.visibleDeductions,
          form.deductionAmounts,
          form.customDeductions,
        ),
        unpaid_leave_deduction: Number.isNaN(leave) || leave < 0 ? 0 : leave,
        employee_notes: form.employeeNotes || undefined,
        employer_notes: form.employerNotes || undefined,
        ...mappedAdditionPayload(form.visibleAdditions, form.additionAmounts),
        recalculate: true,
      })
      if (seq !== calcSeq.current) return false
      queryClient.setQueryData(['payroll-record', companyId, runId, recordId], result)
      return true
    } catch (err) {
      if (seq !== calcSeq.current) return false
      skipHydrate.current = false
      setError(err instanceof Error ? err.message : 'Could not calculate this payslip')
      return false
    } finally {
      if (seq === calcSeq.current) setCalculating(false)
    }
  }

  function queueCalculate() {
    if (locked) return
    window.clearTimeout(calcTimer.current)
    calcTimer.current = window.setTimeout(() => {
      void persistAndCalculate()
    }, 450)
  }

  useEffect(() => {
    if (locked || !record || !employeeQuery.isSuccess || !companyQuery.isFetched) return
    queueCalculate()
  }, [employeeQuery.dataUpdatedAt, recordId, companyQuery.isFetched])

  async function saveInputs(
    next?: { hours?: string; rate?: string; employeeNotes?: string; employerNotes?: string },
    silent = true,
  ) {
    if (next?.hours !== undefined) setHours(next.hours)
    if (next?.rate !== undefined) setRate(next.rate)
    const hoursWorked =
      (next?.hours ?? hours) === '' ? undefined : decimalHours(next?.hours ?? hours)
    const basis = typicalPayBasis(
      (companyQuery.data?.data as Company | undefined)?.employer_defaults?.typical_pay_basis,
    )
    const hasPeriodAmount = latestRef.current.extraPay.some(
      (line) => line.kind === 'monthly' && Number(line.amount) > 0,
    )
    await patchRecord(
      {
        total_hours: hoursWorked,
        wage_per_hour: (next?.rate ?? rate) === '' ? undefined : Number(next?.rate ?? rate),
        ...((hoursWorked && hoursWorked > 0) ||
        ((basis === 'HOURLY' || basis === 'DAILY') && !hasPeriodAmount)
          ? { pay_basis: 'HOURLY' }
          : {}),
        employee_notes: (next?.employeeNotes ?? employeeNotes) || undefined,
        employer_notes: (next?.employerNotes ?? employerNotes) || undefined,
        recalculate: true,
      },
      silent,
    )
  }

  function payLinesPayload(
    lines = extraPay,
    customs = customAdditions,
    visible = visibleAdditions,
    amounts = additionAmounts,
    suppressed = suppressedRepeating,
    suppressedDeductions = suppressedRepeatingDeductions,
  ) {
    const extras = lines.map((line) => ({
      id: line.id,
      kind: line.kind,
      qty: line.qty === '' ? 0 : Number(line.qty),
      rate: line.rate === '' ? 0 : Number(line.rate),
      amount:
        line.kind === 'daily'
          ? Number(line.qty || 0) * Number(line.rate || 0)
          : Number(line.amount || 0),
      ...(line.kind === 'monthly'
        ? { label: line.label || periodPayLabel(run?.pay_frequency) }
        : {}),
    }))
    const unmapped = visible
      .filter((label) => !mappedAdditionFields.has(label))
      .map((label) => ({
        id: `addition-${label}`,
        kind: 'addition' as const,
        label,
        amount: Number(amounts[label] || 0),
        ...flagsFromDraft(emptyPayTypeDraft()),
      }))
    const custom = customs.map((row) => ({
      id: row.id || `addition-${row.name}`,
      kind: 'addition' as const,
      label: row.name,
      amount: Number(row.amount || 0),
      ...(Number(row.qty) > 0 ? { qty: Number(row.qty) } : {}),
      ...(Number(row.rate) > 0 ? { rate: Number(row.rate) } : {}),
      calculationMethod: row.calculationMethod,
      repetition: row.repetition ?? 'Include in this period only',
      ...flagsFromDraft(row),
    }))
    const additionLabels = [...new Set(suppressed.map((item) => item.trim().toLowerCase()).filter(Boolean))]
    const deductionLabels = [
      ...new Set(suppressedDeductions.map((item) => item.trim().toLowerCase()).filter(Boolean)),
    ]
    const meta =
      additionLabels.length === 0 && deductionLabels.length === 0
        ? []
        : [
            {
              id: 'repeating-meta',
              kind: 'meta' as const,
              amount: 0,
              notional: true,
              tax: false,
              nics: false,
              employeePension: false,
              employerPension: false,
              minWage: false,
              ...(additionLabels.length > 0 ? { suppressed: additionLabels } : {}),
              ...(deductionLabels.length > 0 ? { suppressedDeductions: deductionLabels } : {}),
            },
          ]
    return [...extras, ...unmapped, ...custom, ...meta]
  }

  function deductionLinesPayload(
    visible = visibleDeductions,
    amounts = deductionAmounts,
    customs = customDeductions,
  ) {
    const customNames = new Set(customs.map((row) => row.name.trim().toLowerCase()))
    const builtIn = visible
      .filter((label) => !customNames.has(label.trim().toLowerCase()))
      .map((label) => ({
        label,
        amount: Number(amounts[label] || 0),
      }))
    const custom = customs.map((row) => ({
      label: row.name,
      amount: Number(row.amount || 0),
      calculationMethod: row.calculationMethod,
      repetition: row.repetition ?? 'Include in this period only',
      ...deductionFlagsFromDraft(row),
    }))
    return [...builtIn, ...custom]
  }

  async function persistPayLines(
    lines = extraPay,
    customs = customAdditions,
    visible = visibleAdditions,
    amounts = additionAmounts,
  ) {
    const form = latestRef.current
    await patchRecord({
      pay_lines: payLinesPayload(
        lines,
        customs,
        visible,
        amounts,
        form.suppressedRepeating,
        form.suppressedRepeatingDeductions,
      ),
    })
  }

  async function persistDeductions(
    visible = visibleDeductions,
    amounts = deductionAmounts,
    customs = customDeductions,
  ) {
    const form = latestRef.current
    await patchRecord({
      deduction_lines: deductionLinesPayload(visible, amounts, customs),
      pay_lines: payLinesPayload(
        form.extraPay,
        form.customAdditions,
        form.visibleAdditions,
        form.additionAmounts,
        form.suppressedRepeating,
        form.suppressedRepeatingDeductions,
      ),
    })
  }

  function applyHourlyPay(rateValue: string) {
    hourlyAddedRef.current = true
    setShowHourlyPay(true)
    setRate(rateValue)
    void saveInputs({ rate: rateValue })
  }

  function applyDailyPay(rateValue: string) {
    setExtraPay((current) => {
      const next = [
        ...current,
        {
          id: `daily-${Date.now()}`,
          kind: 'daily' as const,
          qty: '',
          rate: rateValue,
          amount: '',
        },
      ]
      void persistPayLines(next)
      return next
    })
  }

  function addPayLine(kind: PayBenefitId) {
    if (locked) return
    setOpenMenu(null)
    if (kind === 'hourly' || kind === 'daily') {
      if (employeeId && employeeQuery.isPending) return
      const saved = kind === 'hourly' ? savedHourlyRate : savedDailyRate
      if (saved) {
        if (kind === 'hourly') applyHourlyPay(saved)
        else applyDailyPay(saved)
        return
      }
      setRatePrompt({ kind, value: '' })
      return
    }
    if (kind === 'period' || kind === 'monthly') {
      const label = kind === 'monthly' ? 'Monthly Pay' : periodPayLabel(run?.pay_frequency)
      setExtraPay((current) => {
        const next = [...current, emptyMonthlyPay(label)]
        void persistPayLines(next)
        return next
      })
      return
    }
    if (kind === 'copy') {
      void act(() => payrollApi.copyPayments(companyId!, runId, recordId))
      return
    }
    setExtraPay((current) => {
      const next = [
        ...current,
        {
          id: `${kind}-${Date.now()}`,
          kind,
          qty: '',
          rate: '',
          amount: '',
        },
      ]
      void persistPayLines(next)
      return next
    })
  }

  function openReverse(line: ExtraPay) {
    setReverseLine(line)
    setReverseTarget('net_pay')
    setReverseAmount('')
    setReverseResult(null)
    setError(null)
  }

  async function calculateReverse() {
    if (!companyId || !reverseLine) return
    const target = Number(reverseAmount)
    if (!reverseAmount.trim() || Number.isNaN(target) || target < 0) {
      setError('Enter the amount you want to achieve')
      return
    }
    setReverseBusy(true)
    setError(null)
    setReverseResult(null)
    try {
      window.clearTimeout(calcTimer.current)
      const saved = await persistAndCalculate()
      if (!saved) return
      const result = await payrollApi.reversePay(companyId, runId, recordId, {
        line_id: reverseLine.id,
        target: reverseTarget,
        amount: target,
      })
      setReverseResult(Number(result.data?.amount ?? 0))
      skipHydrate.current = true
      queryClient.setQueryData(
        ['payroll-record', companyId, runId, recordId],
        await payrollApi.getRecord(companyId, runId, recordId),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reverse calculate this pay')
    } finally {
      setReverseBusy(false)
    }
  }

  function acceptReverse() {
    if (!reverseLine || reverseResult == null) return
    const amount = reverseResult.toFixed(2)
    const lineId = reverseLine.id
    setExtraPay((current) => {
      const next = current.map((item) => (item.id === lineId ? { ...item, amount } : item))
      latestRef.current = { ...latestRef.current, extraPay: next }
      return next
    })
    setReverseLine(null)
    setReverseResult(null)
    window.clearTimeout(calcTimer.current)
    void persistAndCalculate()
  }

  async function confirmRatePrompt() {
    if (!ratePrompt) return
    const entered = Number(ratePrompt.value)
    if (!ratePrompt.value.trim() || Number.isNaN(entered) || entered <= 0) {
      setError(`Enter a ${ratePrompt.kind === 'hourly' ? 'per hour' : 'per day'} rate`)
      return
    }
    const rateValue = entered.toFixed(2)
    if (companyId && employeeId) {
      try {
        await employeesApi.updateEmployment(
          companyId,
          employeeId,
          ratePrompt.kind === 'hourly'
            ? { basic_rate_per_hour: entered }
            : { daily_rate: entered },
        )
        await queryClient.invalidateQueries({ queryKey: ['employee', companyId, employeeId] })
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not save this rate to payment information')
        return
      }
    }
    setError(null)
    if (ratePrompt.kind === 'hourly') applyHourlyPay(rateValue)
    else applyDailyPay(rateValue)
    setRatePrompt(null)
  }

  function rememberRate(kind: 'hourly' | 'daily', value: string) {
    const entered = Number(value)
    if (!companyId || !employeeId || !value.trim() || Number.isNaN(entered) || entered <= 0) return
    const rateValue = entered.toFixed(2)
    const basic = kind === 'hourly' ? employment.basic_rate_per_hour : employment.daily_rate
    const extras = kind === 'hourly' ? employment.extra_hourly_rates : employment.extra_daily_rates
    if (uniqueRates(basic, extras).includes(rateValue)) return
    const savedExtras = uniqueRates(extras).map(Number)
    const payload = firstPositiveRate(basic)
      ? kind === 'hourly'
        ? { extra_hourly_rates: [...savedExtras, entered] }
        : { extra_daily_rates: [...savedExtras, entered] }
      : kind === 'hourly'
        ? { basic_rate_per_hour: entered }
        : { daily_rate: entered }
    void employeesApi
      .updateEmployment(companyId, employeeId, payload)
      .then(() => queryClient.invalidateQueries({ queryKey: ['employee', companyId, employeeId] }))
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Could not save this rate to payment information'),
      )
  }

  function removeVisibleAddition(label: string) {
    if (locked) return
    const nextVisible = visibleAdditions.filter((item) => item !== label)
    const nextAmounts = { ...additionAmounts }
    delete nextAmounts[label]
    setVisibleAdditions(nextVisible)
    setAdditionAmounts(nextAmounts)
    latestRef.current = {
      ...latestRef.current,
      visibleAdditions: nextVisible,
      additionAmounts: nextAmounts,
    }
    void persistAndCalculate()
  }

  function removeCustomAddition(name: string) {
    if (locked) return
    const removed = customAdditions.find((item) => item.name === name)
    const next = customAdditions.filter((item) => item.name !== name)
    const nextSuppressed = isRepeatingRepetition(removed?.repetition)
      ? [...new Set([...suppressedRepeating, name.trim().toLowerCase()])]
      : suppressedRepeating
    setCustomAdditions(next)
    setSuppressedRepeating(nextSuppressed)
    latestRef.current = {
      ...latestRef.current,
      customAdditions: next,
      suppressedRepeating: nextSuppressed,
    }
    void persistAndCalculate()
  }

  function removeCustomDeduction(name: string) {
    if (locked) return
    const removed = customDeductions.find((item) => item.name === name)
    const next = customDeductions.filter((item) => item.name !== name)
    const nextSuppressed = isRepeatingRepetition(removed?.repetition)
      ? [...new Set([...suppressedRepeatingDeductions, name.trim().toLowerCase()])]
      : suppressedRepeatingDeductions
    setCustomDeductions(next)
    setSuppressedRepeatingDeductions(nextSuppressed)
    latestRef.current = {
      ...latestRef.current,
      customDeductions: next,
      suppressedRepeatingDeductions: nextSuppressed,
    }
    void persistAndCalculate()
  }

  function removeDeduction(label: string) {
    if (locked) return
    const nextVisible = visibleDeductions.filter((item) => item !== label)
    const nextAmounts = { ...deductionAmounts }
    delete nextAmounts[label]
    setVisibleDeductions(nextVisible)
    setDeductionAmounts(nextAmounts)
    latestRef.current = {
      ...latestRef.current,
      visibleDeductions: nextVisible,
      deductionAmounts: nextAmounts,
    }
    void persistAndCalculate()
  }

  function addAddition(label: string) {
    if (locked) return
    setOpenMenu(null)
    const item = ADDITION_ITEMS.find((entry) => entry.label === label)
    setVisibleAdditions((current) => (current.includes(label) ? current : [...current, label]))
    setAdditionAmounts((current) => ({
      ...current,
      [label]: current[label] ?? moneyInput(item?.field && record ? record[item.field] : 0),
    }))
  }

  function addDeduction(label: string, amount = '0.00') {
    if (locked) return
    setOpenMenu(null)
    setVisibleDeductions((current) => {
      const next = current.includes(label) ? current : [...current, label]
      setDeductionAmounts((amounts) => {
        const merged = { ...amounts, [label]: amounts[label] ?? amount }
        void persistDeductions(next, merged)
        return merged
      })
      return next
    })
  }

  function applyCompanyPayType(kind: PayTypeKind, entry: CompanyPayTypeEntry) {
    if (locked) return
    setOpenMenu(null)
    const name = entry.name.trim()
    const amount = entry.amount?.trim() || '0.00'
    const flags = {
      tax: entry.tax ?? true,
      nics: entry.nics ?? true,
      employeePension: entry.employeePension ?? false,
      employerPension: entry.employerPension ?? false,
      notional: entry.notional ?? false,
      minWage: entry.minWage ?? true,
    }
    if (kind === 'addition') {
      setCustomAdditions((current) => {
        const next = current.some((row) => row.name === name)
          ? current
          : [
              ...current,
              {
                name,
                amount,
                calculationMethod: entry.calculationMethod,
                repetition: entry.repetition,
                ...flags,
              },
            ]
        void persistPayLines(extraPay, next)
        return next
      })
      return
    }
    setCustomDeductions((current) => {
      const next = current.some((row) => row.name === name)
        ? current
        : [
            ...current,
            {
              name,
              amount,
              calculationMethod: entry.calculationMethod,
              repetition: entry.repetition,
              ...flags,
            },
          ]
      latestRef.current = { ...latestRef.current, customDeductions: next }
      void persistDeductions(visibleDeductions, deductionAmounts, next)
      return next
    })
  }

  function pickCompanyAddition(entry: CompanyPayTypeEntry) {
    if (isCustomCompanyPayType(entry)) {
      applyCompanyPayType('addition', entry)
      return
    }
    addAddition(entry.name)
  }

  function pickCompanyDeduction(entry: CompanyPayTypeEntry) {
    if (isCustomCompanyPayType(entry)) {
      applyCompanyPayType('deduction', entry)
      return
    }
    addDeduction(entry.name)
  }

  function openTypeEditor(kind: PayTypeKind) {
    if (locked) return
    setOpenMenu(null)
    setTypeError(null)
    setPayslipTypeEdit(false)
    setEditingPayslipName(null)
    setTypeDraft(emptyPayTypeDraft())
    setTypeEditor(kind)
  }

  function openPayslipTypeEditor(
    kind: PayTypeKind,
    name: string,
    amount: string,
    line?: CustomAdditionLine | CustomDeductionLine | null,
  ) {
    if (locked) return
    setOpenMenu(null)
    setTypeError(null)
    setPayslipTypeEdit(true)
    setEditingPayslipName(name)
    const catalog =
      kind === 'addition'
        ? payCatalog.additions.find((item) => item.name === name)
        : payCatalog.deductions.find((item) => item.name === name)
    const source = line ?? catalog
    const empty = emptyPayTypeDraft()
    setTypeDraft({
      ...empty,
      name,
      amount: amount.trim() || empty.amount,
      calculationMethod: source?.calculationMethod ?? empty.calculationMethod,
      repetition: source?.repetition ?? empty.repetition,
      tax: source?.tax ?? empty.tax,
      nics: source?.nics ?? empty.nics,
      employeePension: source?.employeePension ?? empty.employeePension,
      employerPension: source?.employerPension ?? empty.employerPension,
      notional: source?.notional ?? empty.notional,
      minWage: source?.minWage ?? empty.minWage,
      reuse: 'one-off',
    })
    setTypeEditor(kind)
  }

  function closeTypeEditor() {
    setTypeEditor(null)
    setTypeError(null)
    setPayslipTypeEdit(false)
    setEditingPayslipName(null)
  }

  function savePayslipTypeOverride() {
    const name = typeDraft.name.trim()
    if (!name) {
      setTypeError('Enter a name for this type.')
      return
    }
    const amount = resolvePayTypeAmount(typeDraft, record)
    const flags = flagsFromDraft(typeDraft)
    const original = editingPayslipName ?? name
    const entry = {
      name,
      amount,
      calculationMethod: typeDraft.calculationMethod,
      repetition: typeDraft.repetition,
      ...flags,
    }
    if (typeEditor === 'addition') {
      const nextVisible = visibleAdditions.filter((item) => item !== original)
      const nextAmounts = { ...additionAmounts }
      delete nextAmounts[original]
      setVisibleAdditions(nextVisible)
      setAdditionAmounts(nextAmounts)
      setCustomAdditions((current) => {
        const next = [...current.filter((row) => row.name !== original), entry]
        latestRef.current = {
          ...latestRef.current,
          customAdditions: next,
          visibleAdditions: nextVisible,
          additionAmounts: nextAmounts,
        }
        void persistPayLines(extraPay, next, nextVisible, nextAmounts)
        return next
      })
    } else if (typeEditor === 'deduction') {
      const nextVisible = visibleDeductions.filter((item) => item !== original)
      const nextAmounts = { ...deductionAmounts }
      delete nextAmounts[original]
      setVisibleDeductions(nextVisible)
      setDeductionAmounts(nextAmounts)
      setCustomDeductions((current) => {
        const next = [...current.filter((row) => row.name !== original), entry]
        latestRef.current = {
          ...latestRef.current,
          customDeductions: next,
          visibleDeductions: nextVisible,
          deductionAmounts: nextAmounts,
        }
        void persistDeductions(nextVisible, nextAmounts, next)
        return next
      })
    }
    closeTypeEditor()
  }

  function savePayTypeForm() {
    if (locked) return
    if (payslipTypeEdit) {
      savePayslipTypeOverride()
      return
    }
    const name = typeDraft.name.trim()
    if (!name) {
      setTypeError('Enter a name for this type.')
      return
    }
    const amount = resolvePayTypeAmount(typeDraft, record)
    const flags = flagsFromDraft(typeDraft)
    if (typeEditor === 'addition') {
      const nextSuppressed = suppressedRepeating.filter(
        (item) => item !== name.trim().toLowerCase(),
      )
      setSuppressedRepeating(nextSuppressed)
      latestRef.current = { ...latestRef.current, suppressedRepeating: nextSuppressed }
      setCustomAdditions((current) => {
        const next = current.some((row) => row.name === name)
          ? current.map((row) =>
              row.name === name
                ? {
                    ...row,
                    amount,
                    calculationMethod: typeDraft.calculationMethod,
                    repetition: typeDraft.repetition,
                    ...flags,
                  }
                : row,
            )
          : [
              ...current,
              {
                name,
                amount,
                calculationMethod: typeDraft.calculationMethod,
                repetition: typeDraft.repetition,
                ...flags,
              },
            ]
        void persistPayLines(extraPay, next)
        return next
      })
    } else if (typeEditor === 'deduction') {
      const nextSuppressed = suppressedRepeatingDeductions.filter(
        (item) => item !== name.trim().toLowerCase(),
      )
      setSuppressedRepeatingDeductions(nextSuppressed)
      latestRef.current = { ...latestRef.current, suppressedRepeatingDeductions: nextSuppressed }
      setCustomDeductions((current) => {
        const next = current.some((row) => row.name === name)
          ? current.map((row) =>
              row.name === name
                ? {
                    ...row,
                    amount,
                    calculationMethod: typeDraft.calculationMethod,
                    repetition: typeDraft.repetition,
                    ...flags,
                  }
                : row,
            )
          : [
              ...current,
              {
                name,
                amount,
                calculationMethod: typeDraft.calculationMethod,
                repetition: typeDraft.repetition,
                ...flags,
              },
            ]
        latestRef.current = { ...latestRef.current, customDeductions: next }
        void persistDeductions(visibleDeductions, deductionAmounts, next)
        return next
      })
    }
    if (typeDraft.reuse === 'remember' && companyId && typeEditor) {
      rememberPayType(companyId, typeEditor, { ...typeDraft, name, amount })
      const current =
        typeEditor === 'addition' ? payCatalog.additions : payCatalog.deductions
      if (!hasPayType(current, name)) {
        const entry = entryFromDraft({ ...typeDraft, name, amount })
        const pay_types =
          typeEditor === 'addition'
            ? { additions: [...payCatalog.additions, entry], deductions: payCatalog.deductions }
            : { additions: payCatalog.additions, deductions: [...payCatalog.deductions, entry] }
        void companiesApi
          .update(companyId, { employer_defaults: { pay_types } })
          .then(() => queryClient.invalidateQueries({ queryKey: ['company', companyId] }))
      }
    }
    closeTypeEditor()
  }

  if (runQuery.isLoading || recordQuery.isLoading) return <Loading />
  if (recordQuery.isError) {
    const message = recordQuery.error instanceof Error ? recordQuery.error.message : 'Payslip not found'
    return <Alert>{message}</Alert>
  }
  if (!record) return <Alert>Payslip not found</Alert>

  const displayName = name === '—' ? 'Employee Name' : name
  const periodEndingLabel = formatPeriodEndingLabel(
    run?.period_end_date ?? run?.period_start_date ?? record?.pay_date,
    run?.pay_frequency,
  )
  const displayedPay = payTotal > 0 ? payTotal.toFixed(2) : ''
  const backTo = payslipReturnPath(
    (location.state as { from?: unknown } | null)?.from,
    payrollListPathFromRun(run),
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-8">
      <p className="text-sm font-semibold text-[#607080]">
        Payroll &nbsp;&nbsp;&gt;&nbsp;&nbsp;
        <span className="text-navy">{displayName} Payslip</span>
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => navigate(backTo)}
          className="flex items-center gap-3 text-[32px] font-semibold leading-none text-navy"
        >
          <ChevronLeft size={25} strokeWidth={2.4} />
          {displayName}
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={toolbarBtn}
            disabled={!recordFinalised && !runLocked}
            onClick={() => {
              if (recordFinalised && !runFullyLocked) {
                void act(async () => {
                  const result = await payrollApi.reopenRecord(companyId!, runId, recordId)
                  await queryClient.invalidateQueries({ queryKey: ['rti', companyId] })
                  return result
                })
                return
              }
              navigate(`/payroll/runs/${runId}/reopen?recordId=${recordId}`)
            }}
          >
            <RefreshCw size={16} />
            Reopen
          </button>
          <CreateSendMenu
            companyId={companyId!}
            runId={runId}
            recordId={recordId}
            payslipReady={recordFinalised}
            onMessage={setMessage}
            onError={setError}
          />
          <button
            type="button"
            className={toolbarBtn}
            disabled={recordFinalised || runFullyLocked}
            onClick={() => void markCurrentDone()}
          >
            <CircleCheck size={16} />
            Mark as done
          </button>
          <PayrollSchedulesMenu />
          <PayrollMoreMenu
            runId={runId}
            recordId={recordId}
            locked={locked}
            onUnavailable={setError}
            extras={
              <button
                type="button"
                className={payrollMoreMenuItem}
                disabled={locked}
                onClick={() =>
                  void act(() => payrollApi.calculateRecord(companyId!, runId, recordId))
                }
              >
                Calculate payslip
              </button>
            }
          />
        </div>
      </div>

      {error ? (
        <div className="mt-4">
          <Alert>{error}</Alert>
        </div>
      ) : null}
      {message ? (
        <div className="mt-4">
          <Alert tone="success">{message}</Alert>
        </div>
      ) : null}
      {minWageWarning ? (
        <div className="mt-4">
          <Alert tone="warning">{minWageWarning}</Alert>
        </div>
      ) : null}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-[16px] bg-white px-6 py-[18px]">
        <p className="min-w-0 flex-1 truncate text-left text-[18px] leading-none text-navy">
          <span className="font-semibold tracking-tight">{displayName}</span>
          {periodEndingLabel ? (
            <span className="font-normal text-[#5a6b7d]"> {periodEndingLabel}</span>
          ) : null}
        </p>
        <PayslipPeriodSwitcher
          schedules={scheduleList}
          scheduleId={currentScheduleId}
          periodKey={currentPeriodKey}
          disabled={switchingPeriod}
          onScheduleChange={changeEmployeeSchedule}
          onPeriodChange={(nextPeriod) => void openEmployeePeriod(currentScheduleId, nextPeriod)}
        />
      </div>

      <div className="mt-6 grid shrink-0 gap-4 xl:grid-cols-[276px_minmax(0,1fr)_358px]">
        <aside className="h-[min(798px,calc(100vh-16rem))] overflow-hidden rounded-[10px] border border-[#d9d9d9] bg-white">
          <div className="h-full overflow-y-auto">
            {sidebarRecords.map((item, index) => {
              const selected = idOf(item) === recordId
              const itemName = fullName(item.employees?.first_name, item.employees?.last_name)
              const marker = payslipProgress(item.status, runLocked)
              return (
                <Link
                  key={idOf(item)}
                  to={`/payroll/runs/${runId}/records/${idOf(item)}`}
                  state={{ from: backTo }}
                  className={`flex h-[39px] items-center gap-3 border-b border-[#d9d9d9] px-4 text-xs font-medium ${
                    selected ? 'bg-navy text-white' : 'text-navy hover:bg-cream'
                  } ${index === 0 ? 'rounded-t-[10px]' : ''}`}
                >
                  <BrandIcon
                    src={iconPerson}
                    alt=""
                    className="size-4"
                    tone={selected ? 'navy' : 'light'}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {itemName === '—' ? 'Employee Name' : itemName}
                  </span>
                  {marker === 'tick' ? (
                    <Check
                      size={12}
                      className={selected ? 'text-white' : 'text-navy'}
                    />
                  ) : marker === 'star' ? (
                    <Star
                      size={12}
                      className={selected ? 'fill-white text-white' : 'fill-navy text-navy'}
                    />
                  ) : item.is_starter || item.is_leaver ? (
                    <Flag
                      size={12}
                      className={selected ? 'fill-white text-white' : 'fill-navy text-navy'}
                    />
                  ) : null}
                </Link>
              )
            })}
          </div>
        </aside>

        <div className="min-w-0 space-y-4">
          <h2 className="text-2xl font-semibold text-navy">
            {run?.pay_date
              ? `${hmrcPeriodLabel(run.pay_frequency, {
                  number: Number(run.tax_week ?? run.tax_month ?? 0),
                  taxWeek: run.tax_week ?? null,
                  taxMonth: run.tax_month ?? null,
                  payDate: parseDateKey(String(run.pay_date).slice(0, 10)),
                })} · `
              : ''}
            {formatPeriodRange(run?.period_start_date, run?.period_end_date)}
          </h2>

          <section className="rounded-[10px] border border-[#d9d9d9] bg-white p-5">
            <h3 className="mb-4 flex items-center gap-3 text-xl font-semibold text-navy">
              <span className="flex size-[42px] items-center justify-center rounded-full bg-[#f0f5fe] text-navy">
                <Wallet size={18} />
              </span>
              Pay and Benefits
            </h3>
            <div className="space-y-3">
              {showHourlyPay ? (
                <PayRow
                  qty={hours}
                  qtySuffix="basic hours"
                  rate={rate}
                  rateOptions={rateOptions}
                  rateUnit="per hour"
                  total={displayedPay}
                  locked={locked}
                  onRemove={
                    locked
                      ? undefined
                      : () => {
                          hourlyAddedRef.current = false
                          setShowHourlyPay(false)
                          setHours('')
                          const basis = typicalPayBasis(
                            (companyQuery.data?.data as Company | undefined)?.employer_defaults
                              ?.typical_pay_basis,
                          )
                          setExtraPay((current) => {
                            if (basis === 'DAILY' && !current.some((line) => line.kind === 'daily')) {
                              return [emptyDailyPay(savedDailyRate ?? ''), ...current]
                            }
                            if (
                              basis === 'ANNUAL' &&
                              !current.some((line) => line.kind === 'monthly')
                            ) {
                              return [emptyMonthlyPay(periodPayLabel(run?.pay_frequency)), ...current]
                            }
                            return current
                          })
                          void patchRecord({
                            total_hours: 0,
                            ...(basis === 'HOURLY' || basis === 'DAILY' ? { pay_basis: 'HOURLY' } : {}),
                          })
                        }
                  }
                  onQtyChange={(value) => {
                    setHours(value)
                    queueCalculate()
                  }}
                  onQtyBlur={() => {
                    window.clearTimeout(calcTimer.current)
                    void persistAndCalculate()
                  }}
                  onRateChange={(value) => {
                    setRate(value)
                    latestRef.current = { ...latestRef.current, rate: value }
                    queueCalculate()
                    rememberRate('hourly', value)
                  }}
                />
              ) : null}
              {extraPay.map((line) => {
                const amountOnly = line.kind === 'benefit' || line.kind === 'monthly'
                return (
                <PayRow
                  key={line.id}
                  qty={amountOnly ? '' : line.qty}
                  qtySuffix={line.kind === 'daily' ? 'days' : ''}
                  hideQty={amountOnly}
                  rate={amountOnly ? '' : line.rate}
                  rateOptions={
                    line.kind === 'daily'
                      ? [...new Set([line.rate, ...dailyRateOptions].filter(Boolean))]
                      : [...new Set([line.rate, ...rateOptions].filter(Boolean))]
                  }
                  rateUnit={line.kind === 'daily' ? 'per day' : ''}
                  hideRate={amountOnly}
                  label={
                    line.kind === 'monthly'
                      ? line.label || periodPayLabel(run?.pay_frequency)
                      : line.kind === 'benefit'
                        ? 'Payrolled benefit'
                        : ''
                  }
                  total={
                    amountOnly
                      ? line.amount
                      : line.qty === '' || line.rate === ''
                        ? ''
                        : (Number(line.qty || 0) * Number(line.rate || 0)).toFixed(2)
                  }
                  totalEditable={amountOnly}
                  locked={locked}
                  onRemove={
                    locked
                      ? undefined
                      : () => {
                          const next = extraPay.filter((item) => item.id !== line.id)
                          setExtraPay(next)
                          void persistPayLines(next)
                        }
                  }
                  onQtyChange={(value) => {
                    setExtraPay((current) =>
                      current.map((item) => (item.id === line.id ? { ...item, qty: value } : item)),
                    )
                    queueCalculate()
                  }}
                  onQtyBlur={() => {
                    window.clearTimeout(calcTimer.current)
                    void persistAndCalculate()
                  }}
                  onRateChange={(value) => {
                    setExtraPay((current) => {
                      const next = current.map((item) =>
                        item.id === line.id ? { ...item, rate: value } : item,
                      )
                      latestRef.current = { ...latestRef.current, extraPay: next }
                      return next
                    })
                    queueCalculate()
                    if (line.kind === 'daily') rememberRate('daily', value)
                  }}
                  onTotalChange={(value) => {
                    setExtraPay((current) =>
                      current.map((item) => (item.id === line.id ? { ...item, amount: value } : item)),
                    )
                    queueCalculate()
                  }}
                  onTotalBlur={() => {
                    window.clearTimeout(calcTimer.current)
                    void persistAndCalculate()
                  }}
                  annualSalary={
                    line.kind === 'monthly'
                      ? Number(line.amount || 0) *
                        periodsForPayLabel(line.label || periodPayLabel(run?.pay_frequency), run?.pay_frequency)
                      : undefined
                  }
                  onReverse={line.kind === 'monthly' && !locked ? () => openReverse(line) : undefined}
                />
                )
              })}
            </div>
            {locked ? null : (
            <PortalMenu
              open={openMenu === 'pay'}
              width={280}
              trigger={<AddToggle open={openMenu === 'pay'} onClick={() => toggleMenu('pay')} />}
            >
              {payBenefitItems(run?.pay_frequency).map((item) => (
                <div key={item.id}>
                  {'divideBefore' in item && item.divideBefore ? <MenuDivider /> : null}
                  <MenuItem onClick={() => addPayLine(item.id)}>{item.label}</MenuItem>
                </div>
              ))}
            </PortalMenu>
            )}
          </section>

          {reverseLine
            ? createPortal(
                <div
                  className="fixed inset-0 z-[80] flex items-center justify-center bg-navy/40 px-4"
                  role="presentation"
                  onClick={() => {
                    if (!reverseBusy) setReverseLine(null)
                  }}
                >
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="reverse-calculation-title"
                    className="w-full max-w-[520px] rounded-[16px] bg-white p-6 shadow-xl"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <h3 id="reverse-calculation-title" className="text-lg font-semibold text-navy">
                      Reverse calculation
                    </h3>
                    <p className="mt-4 text-sm text-navy">I want to achieve a</p>
                    <div className="mt-2 flex items-center gap-2">
                      <select
                        className={`${inputClass} min-w-0 flex-1`}
                        value={reverseTarget}
                        disabled={reverseBusy}
                        onChange={(event) => {
                          setReverseTarget(event.target.value as ReverseTarget)
                          setReverseResult(null)
                        }}
                      >
                        {REVERSE_TARGETS.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <span className="shrink-0 text-sm text-navy">of</span>
                      <span className="flex w-[148px] shrink-0">
                        <span className="flex h-[35px] items-center rounded-l-[6px] border-[0.5px] border-r-0 border-[#d9d9d9] bg-white px-2 text-xs text-navy">
                          £
                        </span>
                        <input
                          className={`${inputClass} min-w-0 flex-1 rounded-l-none`}
                          value={reverseAmount}
                          inputMode="decimal"
                          aria-label="Amount to achieve"
                          disabled={reverseBusy}
                          onChange={(event) => {
                            setReverseAmount(event.target.value)
                            setReverseResult(null)
                          }}
                        />
                      </span>
                    </div>
                    <div className="mt-4 flex justify-center">
                      <Button type="button" disabled={reverseBusy} onClick={() => void calculateReverse()}>
                        {reverseBusy ? 'Calculating…' : 'Calculate'}
                      </Button>
                    </div>
                    {reverseResult != null ? (
                      <p className="mt-4 text-sm font-medium text-emerald-700">
                        The {(reverseLine.label || periodPayLabel(run?.pay_frequency)).replace(/\s*pay$/i, '').toLowerCase()}{' '}
                        payment amount has been set to {money(reverseResult)}.
                      </p>
                    ) : null}
                    <div className="mt-6 flex justify-end gap-3">
                      <Button
                        variant="secondary"
                        type="button"
                        disabled={reverseBusy}
                        onClick={() => setReverseLine(null)}
                      >
                        Undo and Cancel
                      </Button>
                      <Button type="button" disabled={reverseBusy || reverseResult == null} onClick={acceptReverse}>
                        Accept
                      </Button>
                    </div>
                  </div>
                </div>,
                document.body,
              )
            : null}

          <section className="rounded-[10px] border border-[#d9d9d9] bg-white p-5">
            <h3 className="mb-3 flex items-center gap-3 text-xl font-semibold text-navy">
              <span className="flex size-[42px] items-center justify-center rounded-full bg-[#f0f5fe] text-navy">
                <Scale size={18} />
              </span>
              Statutory Pay
            </h3>
            {statutoryItems.length === 0 ? (
              <p className="text-xs font-medium text-[#607080] underline">(None)</p>
            ) : (
              <div className="space-y-1 text-sm text-navy">
                {statutoryItems.map(([label, value]) => (
                  <div key={label} className="flex justify-between">
                    <span>{label}</span>
                    <span className="tabular-nums">{money(value)}</span>
                  </div>
                ))}
              </div>
            )}
            {Number(leaveSummary.awe ?? 0) > 0 ? (
              <p className="mt-3 text-[11px] leading-relaxed text-[#607080]">
                {Number(leaveSummary.sick_pay ?? 0) > 0
                  ? `Average weekly earnings of ${money(leaveSummary.awe)} are the Class 1 earnings paid before the first sick day. Weekly SSP is ${money(leaveSummary.ssp_weekly)}, the lower of 80% of those earnings and the flat rate. ${leaveSummary.ssp_days_paid} of ${leaveSummary.ssp_qualifying_days} qualifying days is ${money(leaveSummary.sick_pay)}. `
                  : `Calculated from HMRC ${String(leaveSummary.tax_year ?? '2026/27')} rates using average weekly earnings of ${money(leaveSummary.awe)}. SSP is the lower of 80% of AWE and the weekly flat rate. `}
                SMP is 90% of AWE for 6 weeks, then the lower of the HMRC standard rate and 90% of AWE.
                SPP is the lower of the HMRC standard rate and 90% of AWE.
              </p>
            ) : null}
          </section>

          <section className="rounded-[10px] border border-[#d9d9d9] bg-white p-5">
            <h3 className="mb-3 flex items-center gap-3 text-xl font-semibold text-navy">
              <span className="flex size-[42px] items-center justify-center rounded-full bg-[#f0f5fe] text-navy">
                <CalendarDays size={18} />
              </span>
              Calendar leave this period
            </h3>
            {leaveLines.length === 0 ? (
              <p className="text-xs font-medium text-[#607080]">No calendar leave in this pay period.</p>
            ) : (
              <div className="space-y-2 text-sm text-navy">
                {leaveLines.map(([label, days, amount, hint]) => (
                  <div key={label} className="flex items-start justify-between gap-3">
                    <span>
                      {label}
                      <span className="mt-0.5 block text-[11px] font-medium text-[#607080]">
                        {String(days ?? 0)} day{Number(days) === 1 ? '' : 's'}
                        {hint ? ` · ${hint}` : ''}
                      </span>
                    </span>
                    <span className="tabular-nums font-semibold">
                      {amount == null || amount === '' ? '' : money(amount)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-[10px] border border-[#d9d9d9] bg-white p-5">
            <h3 className="mb-3 flex items-center gap-3 text-xl font-semibold text-navy">
              <span className="flex size-[42px] items-center justify-center rounded-full bg-[#f0f5fe] text-navy">
                <Plus size={16} />
              </span>
              Additions and Deductions
            </h3>
            {pensionEnrolled ? (
              <PayLineGroup title="Pension" tone="pension">
                <p className="text-xs font-medium text-navy">
                  {str(pension.provider_name) || `${companyName} (NEST)`}
                </p>
                <div className="space-y-2">
                  {[
                    ['Employee contribution', ratePercent(pension.employee_rate, 5)],
                    ['Employer contribution', ratePercent(pension.employer_rate, 3)],
                  ].map(([label, value]) => (
                    <div key={label} className="flex items-center justify-between gap-3 text-xs text-navy">
                      <span>{label}</span>
                      <div className="flex">
                        <span className="flex h-[25px] items-center rounded-l-[6px] border-[0.5px] border-r-0 border-[#d9d9d9] bg-white px-2">
                          %
                        </span>
                        <span className="flex h-[25px] min-w-[68px] items-center justify-end rounded-r-[6px] border-[0.5px] border-[#d9d9d9] bg-white px-3 tabular-nums">
                          {Number(value).toFixed(1)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
                {Number(record?.employee_pension ?? 0) === 0 &&
                Number(record?.employer_pension ?? 0) === 0 ? (
                  <p className="text-[11px] text-[#607080]">
                    Pension is £0 this period because qualifying earnings are £0. Employee 5% and employer 3% apply to
                    pay between the lower and upper qualifying limits (£120 a week / £240 a fortnight / £480 every four
                    weeks / £520 a month).
                  </p>
                ) : null}
              </PayLineGroup>
            ) : (
              <PayLineGroup title="Pension" tone="pension">
                <p className="text-xs text-[#607080]">
                  Not enrolled — Employee Pension, Employer Pension and pensionable gross are not calculated on this
                  payslip.
                </p>
              </PayLineGroup>
            )}
            {customAdditions.length > 0 || visibleAdditions.length > 0 ? (
              <PayLineGroup title="Additions" tone="addition">
                {customAdditions.map((row) =>
                  isHourlyAddition(row) ? (
                    <PayRow
                      key={row.id || row.name}
                      label={row.name}
                      qty={row.qtyText ?? (row.qty != null ? formatDecimalHours(Number(row.qty)) : '')}
                      qtySuffix="hours"
                      rate={row.rate != null ? Number(row.rate).toFixed(2) : ''}
                      rateOptions={[
                        ...new Set(
                          [row.rate != null ? Number(row.rate).toFixed(2) : '', ...rateOptions].filter(Boolean),
                        ),
                      ]}
                      rateUnit="per hour"
                      total={row.amount}
                      locked={locked}
                      onRemove={locked ? undefined : () => removeCustomAddition(row.name)}
                      onQtyChange={(value) => {
                        setCustomAdditions((current) =>
                          current.map((item) =>
                            item.name === row.name ? { ...item, qtyText: value } : item,
                          ),
                        )
                      }}
                      onQtyBlur={() => {
                        setCustomAdditions((current) => {
                          const next = current.map((item) => {
                            if (item.name !== row.name) return item
                            const qty = decimalHours(item.qtyText ?? '')
                            return {
                              ...item,
                              qty,
                              qtyText: formatDecimalHours(qty) || item.qtyText,
                              amount: (qty * Number(item.rate || 0)).toFixed(2),
                            }
                          })
                          latestRef.current = { ...latestRef.current, customAdditions: next }
                          return next
                        })
                        window.clearTimeout(calcTimer.current)
                        void persistAndCalculate()
                      }}
                      onRateChange={(value) => {
                        const nextRate = Number(value) || 0
                        setCustomAdditions((current) => {
                          const next = current.map((item) =>
                            item.name === row.name
                              ? {
                                  ...item,
                                  rate: nextRate,
                                  amount: (Number(item.qty || 0) * nextRate).toFixed(2),
                                }
                              : item,
                          )
                          latestRef.current = { ...latestRef.current, customAdditions: next }
                          return next
                        })
                        queueCalculate()
                      }}
                    />
                  ) : (
                  <AmountRow
                    key={row.name}
                    label={row.name}
                    value={row.amount}
                    locked={locked}
                    tone="addition"
                    onEdit={() => openPayslipTypeEditor('addition', row.name, row.amount, row)}
                    onRemove={() => removeCustomAddition(row.name)}
                    onChange={(value) => {
                      setCustomAdditions((current) =>
                        current.map((item) => (item.name === row.name ? { ...item, amount: value } : item)),
                      )
                      queueCalculate()
                    }}
                    onBlur={(value) => {
                      setCustomAdditions((current) =>
                        current.map((item) => (item.name === row.name ? { ...item, amount: value } : item)),
                      )
                      window.clearTimeout(calcTimer.current)
                      void persistAndCalculate()
                    }}
                  />
                  ),
                )}
                {visibleAdditions.map((label) => (
                  <AmountRow
                    key={label}
                    label={label}
                    value={additionAmounts[label] ?? '0.00'}
                    locked={locked}
                    tone="addition"
                    onEdit={() =>
                      openPayslipTypeEditor('addition', label, additionAmounts[label] ?? '0.00')
                    }
                    onRemove={() => removeVisibleAddition(label)}
                    onChange={(value) => {
                      setAdditionAmounts((current) => ({ ...current, [label]: value }))
                      queueCalculate()
                    }}
                    onBlur={(value) => {
                      setAdditionAmounts((current) => ({ ...current, [label]: value }))
                      window.clearTimeout(calcTimer.current)
                      void persistAndCalculate()
                    }}
                  />
                ))}
              </PayLineGroup>
            ) : null}
            {customDeductions.length > 0 || visibleDeductions.length > 0 ? (
              <PayLineGroup title="Deductions" tone="deduction">
                {customDeductions.map((row) => (
                  <AmountRow
                    key={row.name}
                    label={row.name}
                    value={row.amount}
                    locked={locked}
                    tone="deduction"
                    onEdit={() => openPayslipTypeEditor('deduction', row.name, row.amount, row)}
                    onRemove={() => removeCustomDeduction(row.name)}
                    onChange={(value) => {
                      setCustomDeductions((current) => {
                        const next = current.map((item) =>
                          item.name === row.name ? { ...item, amount: value } : item,
                        )
                        latestRef.current = { ...latestRef.current, customDeductions: next }
                        return next
                      })
                      queueCalculate()
                    }}
                    onBlur={(value) => {
                      setCustomDeductions((current) => {
                        const next = current.map((item) =>
                          item.name === row.name ? { ...item, amount: value } : item,
                        )
                        latestRef.current = { ...latestRef.current, customDeductions: next }
                        return next
                      })
                      window.clearTimeout(calcTimer.current)
                      void persistAndCalculate()
                    }}
                  />
                ))}
                {visibleDeductions.map((label) => (
                  <AmountRow
                    key={label}
                    label={label}
                    value={deductionAmounts[label] ?? '0.00'}
                    locked={locked}
                    tone="deduction"
                    onEdit={() =>
                      openPayslipTypeEditor('deduction', label, deductionAmounts[label] ?? '0.00')
                    }
                    onRemove={() => removeDeduction(label)}
                    onChange={(value) => {
                      setDeductionAmounts((current) => ({ ...current, [label]: value }))
                      queueCalculate()
                    }}
                    onBlur={(value) => {
                      setDeductionAmounts((current) => ({ ...current, [label]: value }))
                      window.clearTimeout(calcTimer.current)
                      void persistAndCalculate()
                    }}
                  />
                ))}
              </PayLineGroup>
            ) : null}
            {locked ? null : (
            <PortalMenu
              open={openMenu === 'additions'}
              width={430}
              preferUp
              className="grid grid-cols-2 divide-x divide-[#d9d9d9]"
              trigger={
                <AddToggle open={openMenu === 'additions'} onClick={() => toggleMenu('additions')} />
              }
            >
                  <div className="py-1">
                    {additionMenu.map((item) => (
                      <MenuItem
                        key={item.name}
                        icon={<ArrowIcon />}
                        onClick={() => pickCompanyAddition(item)}
                      >
                        {item.name}
                      </MenuItem>
                    ))}
                    <MenuItem
                      tone="blue"
                      onClick={() => openTypeEditor('addition')}
                    >
                      New addition type..
                    </MenuItem>
                  </div>
                  <div className="py-1">
                    {deductionMenu.map((item) => (
                      <MenuItem
                        key={item.name}
                        icon={<ArrowIcon />}
                        onClick={() => pickCompanyDeduction(item)}
                      >
                        {item.name}
                      </MenuItem>
                    ))}
                    <MenuItem tone="blue" onClick={() => openTypeEditor('deduction')}>
                      New deduction type...
                    </MenuItem>
                    <MenuDivider />
                    {DEDUCTION_LINKS.map((label) => (
                      <MenuItem
                        key={label}
                        tone="blue"
                        onClick={() => {
                          setOpenMenu(null)
                          if (employeeId) navigate(`/employees/pensions/${employeeId}`)
                        }}
                      >
                        {label}
                      </MenuItem>
                    ))}
                  </div>
            </PortalMenu>
            )}
          </section>

          <section className="rounded-[10px] border border-[#d9d9d9] bg-white p-5">
            <h3 className="mb-3 flex items-center gap-3 text-xl font-semibold text-navy">
              <span className="flex size-[42px] items-center justify-center rounded-full bg-[#f0f5fe] text-navy">
                <Pencil size={16} />
              </span>
              Notes
            </h3>
            <div className="space-y-3">
              {showEmployeeNotes ? (
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-muted">
                    Note for employee (appears on payslip)
                  </span>
                  <textarea
                    className={`${inputClass} h-20 w-full py-2`}
                    value={employeeNotes}
                    disabled={locked}
                    onChange={(event) => setEmployeeNotes(event.target.value)}
                    onBlur={() => void saveInputs()}
                  />
                </label>
              ) : null}
              {showEmployerNotes ? (
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-muted">
                    Note for employer (does not appear on payslip)
                  </span>
                  <textarea
                    className={`${inputClass} h-20 w-full py-2`}
                    value={employerNotes}
                    disabled={locked}
                    onChange={(event) => setEmployerNotes(event.target.value)}
                    onBlur={() => void saveInputs()}
                  />
                </label>
              ) : null}
            </div>
            {locked || (showEmployeeNotes && showEmployerNotes) ? null : (
            <PortalMenu
              open={openMenu === 'notes'}
              width={280}
              trigger={<AddToggle open={openMenu === 'notes'} onClick={() => toggleMenu('notes')} />}
            >
                  {showEmployeeNotes ? null : (
                    <MenuItem
                      icon={<User size={14} className="shrink-0" />}
                      onClick={() => {
                        setShowEmployeeNotes(true)
                        setOpenMenu(null)
                      }}
                    >
                      Note for employee (appears on payslip)
                    </MenuItem>
                  )}
                  {showEmployerNotes ? null : (
                    <MenuItem
                      icon={<UserX size={14} className="shrink-0" />}
                      onClick={() => {
                        setShowEmployerNotes(true)
                        setOpenMenu(null)
                      }}
                    >
                      Note for employer (does not appear on payslip)
                    </MenuItem>
                  )}
            </PortalMenu>
            )}
          </section>
        </div>

        <aside className="flex h-[min(798px,calc(100vh-16rem))] flex-col overflow-hidden rounded-[10px] border border-[#d9d9d9] bg-white">
          <div
            className={`flex shrink-0 gap-3 px-5 py-4 text-[13px] leading-[18px] text-white ${
              locked ? 'bg-[#4289e4]' : 'bg-navy-mid'
            }`}
          >
            <CircleCheck size={18} className="mt-0.5 shrink-0" />
            <p>
              {locked ? (
                <>
                  This payslip has been finalised with a pay date of{' '}
                  <span className="font-semibold">{formatLongDate(record.pay_date ?? run?.pay_date)}.</span>
                </>
              ) : (
                <>
                  {calculating ? 'Updating calculation for pay date ' : 'Draft payslip for pay date '}
                  <span className="font-semibold">{formatLongDate(record.pay_date ?? run?.pay_date)}.</span>
                </>
              )}
            </p>
          </div>
          <div className="flex shrink-0 items-start justify-between gap-3 px-5 py-4 text-xs text-navy">
            <div className="min-w-0 flex-1 space-y-2">
            {[
              ['Tax code', formatTaxCodeWithBasis(
                recordFinalised
                  ? str(record.tax_code) || str(tax.tax_code)
                  : str(tax.tax_code) || str(record.tax_code),
                recordFinalised
                  ? record.week1month1 ?? tax.week1month1
                  : tax.week1month1 ?? record.week1month1,
                run?.pay_frequency,
              )],
              ['NI category', str(record.ni_category) || str(tax.ni_category) || '—'],
              ['Department', str(employment.department) || companyName],
              ['Pay method', hasBank ? 'Credit Transfer' : '—'],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <span className="font-medium">{label}</span>
                <span className="text-right font-semibold">{value}</span>
              </div>
            ))}
            </div>
            <Link
              to={`/employees/${record.employee_id}`}
              className="inline-flex h-[52px] w-[72px] shrink-0 flex-col items-center justify-center rounded-[8px] border-[0.5px] border-navy bg-white text-[10px] font-medium leading-tight text-navy hover:bg-cream"
            >
              <Pencil size={14} className="mb-1" />
              Edit Settings
            </Link>
          </div>
          <div className="shrink-0 px-5">
            <div className="flex rounded-[10px] bg-[#f0f5fe] p-0.5">
              <button
                type="button"
                className={`h-[34px] flex-1 rounded-[10px] text-xs font-semibold text-navy ${
                  periodTab === 'period' ? 'bg-white' : ''
                }`}
                onClick={() => setPeriodTab('period')}
              >
                This Period
              </button>
              <button
                type="button"
                className={`h-[34px] flex-1 rounded-[10px] text-xs font-semibold text-navy ${
                  periodTab === 'ytd' ? 'bg-white' : ''
                }`}
                onClick={() => setPeriodTab('ytd')}
              >
                Year to Date
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {periodTab === 'ytd' ? (
            <div className="mt-2 px-5 pb-4">
              {ytdSections.map((section) => (
                <YtdSection
                  key={section.id}
                  title={section.title}
                  open={ytdOpen[section.id]}
                  groups={section.groups}
                  onToggle={() =>
                    setYtdOpen((current) => ({
                      ...current,
                      [section.id]: !current[section.id],
                    }))
                  }
                />
              ))}
            </div>
          ) : (
          <div className="mt-4 space-y-0 px-5 pb-5 text-xs text-navy">
            {summaryRows.map(([label, value], index) => (
              <div
                key={label}
                className={`flex justify-between gap-3 py-2 ${
                  index < summaryRows.length - 1 ? 'border-b border-[#d9d9d9]' : ''
                }`}
              >
                <span>{label}</span>
                <span className="font-medium tabular-nums">
                  {moneyOrDash(value)}
                </span>
              </div>
            ))}
          </div>
          )}
          </div>
        </aside>
      </div>
      {typeEditor && !locked
        ? createPortal(
            <div
              className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-navy/40 px-4 py-10"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) closeTypeEditor()
              }}
            >
              <div className="w-full max-w-4xl pointer-events-auto">
                <PayTypeEditor
                  kind={typeEditor}
                  draft={typeDraft}
                  onChange={setTypeDraft}
                  onCancel={closeTypeEditor}
                  onSave={savePayTypeForm}
                  locked={locked}
                  error={typeError}
                  mode={payslipTypeEdit ? 'edit' : 'create'}
                  scope={payslipTypeEdit ? 'payslip' : 'company'}
                />
              </div>
            </div>,
            document.body,
          )
        : null}
      {ratePrompt ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy/40 px-4">
          <form
            className="w-full max-w-[400px] rounded-[16px] bg-white p-6 shadow-xl"
            onSubmit={(event) => {
              event.preventDefault()
              confirmRatePrompt()
            }}
          >
            <h3 className="text-lg font-semibold text-navy">
              {ratePrompt.kind === 'hourly' ? 'Enter hourly rate' : 'Enter daily rate'}
            </h3>
            <p className="mt-1 text-sm text-muted">
              This employee has no {ratePrompt.kind === 'hourly' ? 'hourly' : 'daily'} rate in Payment
              information. Enter it once and it will be saved on their employee record for future
              payrolls.
            </p>
            {employeeId ? (
              <Link
                to={`/employees/${employeeId}?tab=Payment`}
                className="mt-2 inline-block text-sm font-medium text-[#4289e4] underline"
                onClick={() => setRatePrompt(null)}
              >
                Open payment information
              </Link>
            ) : null}
            <label className="mt-4 block">
              <span className="mb-1.5 block text-xs font-medium text-navy">
                {ratePrompt.kind === 'hourly' ? 'Rate per hour' : 'Rate per day'}
              </span>
              <div className="flex">
                <span className="flex h-[35px] items-center rounded-l-[6px] border-[0.5px] border-r-0 border-[#d9d9d9] bg-white px-3 text-sm text-navy">
                  £
                </span>
                <input
                  autoFocus
                  className={`${inputClass} min-w-0 flex-1 rounded-l-none`}
                  value={ratePrompt.value}
                  placeholder="0.00"
                  inputMode="decimal"
                  onChange={(event) =>
                    setRatePrompt((current) =>
                      current ? { ...current, value: event.target.value } : current,
                    )
                  }
                />
              </div>
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRatePrompt(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!ratePrompt.value.trim()}>Add</Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  )
}

function YtdSection({
  title,
  open,
  groups,
  onToggle,
}: {
  title: string
  open: boolean
  groups: Array<Array<readonly [string, unknown]>>
  onToggle: () => void
}) {
  return (
    <section className="border-b border-[#e6e4df] last:border-b-0">
      <button
        type="button"
        className="flex w-full items-center gap-2 py-2.5 text-left text-[11px] font-semibold uppercase tracking-[0.04em] text-navy"
        onClick={onToggle}
        aria-expanded={open}
      >
        <ChevronDown
          size={14}
          className={`shrink-0 text-navy transition-transform ${open ? '' : '-rotate-90'}`}
        />
        {title}
      </button>
      {open ? (
        <div className="pb-3">
          {groups.map((rows, index) => (
            <div
              key={rows.map(([label]) => label).join('-')}
              className={`space-y-1 py-2 ${
                index < groups.length - 1 ? 'border-b border-[#d9d9d9]' : ''
              }`}
            >
              {rows.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3 text-xs text-navy">
                  <span className="italic text-navy/80">{label}</span>
                  <span className="font-semibold tabular-nums">{moneyOrDash(value)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  )
}

function PayRow({
  qty,
  qtySuffix,
  hideQty,
  rate,
  rateOptions,
  rateUnit,
  hideRate,
  label,
  total,
  totalEditable,
  locked,
  onQtyChange,
  onQtyBlur,
  onRateChange,
  onTotalChange,
  onTotalBlur,
  onRemove,
  annualSalary,
  onReverse,
}: {
  qty: string
  qtySuffix: string
  hideQty?: boolean
  rate: string
  rateOptions: string[]
  rateUnit: string
  hideRate?: boolean
  label?: string
  total: string
  totalEditable?: boolean
  locked: boolean
  onQtyChange?: (value: string) => void
  onQtyBlur?: () => void
  onRateChange?: (value: string) => void
  onTotalChange?: (value: string) => void
  onTotalBlur?: () => void
  onRemove?: () => void
  annualSalary?: number
  onReverse?: () => void
}) {
  const [customRate, setCustomRate] = useState<string | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  useEffect(() => {
    if (!editOpen) return
    function close(event: MouseEvent) {
      if (!(event.target as HTMLElement).closest('[data-menu]')) setEditOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [editOpen])
  const cancelCustom = useRef(false)
  const selected = rate === '' ? '' : Number(rate || 0).toFixed(2)

  function commitCustomRate() {
    if (cancelCustom.current) {
      cancelCustom.current = false
      return
    }
    const entered = Number(customRate)
    if (customRate != null && customRate.trim() && !Number.isNaN(entered) && entered > 0) {
      onRateChange?.(entered.toFixed(2))
    }
    setCustomRate(null)
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
          type="button"
          className="flex size-[35px] shrink-0 items-center justify-center rounded-[6px] border-[0.5px] border-[#d9d9d9] bg-white text-lg leading-none text-navy hover:bg-cream disabled:cursor-not-allowed disabled:opacity-40"
          onClick={onRemove}
          disabled={locked || !onRemove}
          aria-label="Remove pay line"
        >
          −
        </button>
      {label ? <span className="shrink-0 text-xs font-medium text-navy">{label}</span> : null}
      {hideQty ? null : (
        <div className="flex shrink-0">
          <input
            className={`${inputClass} pay-line-control w-[72px] shrink-0 rounded-r-none`}
            value={qty}
            placeholder=""
            disabled={locked}
            onChange={(event) => onQtyChange?.(event.target.value)}
            onBlur={onQtyBlur}
          />
          <span className="flex h-[35px] shrink-0 items-center whitespace-nowrap rounded-r-[6px] border-[0.5px] border-l-0 border-[#d9d9d9] bg-[#f8f7f4] px-3 text-xs text-navy">
            {qtySuffix}
          </span>
        </div>
      )}
      {hideRate ? null : (
        <>
          <span className="shrink-0 text-xs text-navy">at</span>
          {customRate != null ? (
            <div className="flex shrink-0">
              <span className="flex h-[35px] items-center rounded-l-[6px] border-[0.5px] border-r-0 border-[#d9d9d9] bg-white px-2 text-xs text-navy">
                £
              </span>
              <input
                autoFocus
                className={`${inputClass} pay-line-control w-[72px] shrink-0 rounded-none px-2`}
                value={customRate}
                placeholder="0.00"
                inputMode="decimal"
                aria-label={`Change ${rateUnit} rate`}
                onChange={(event) => setCustomRate(event.target.value)}
                onBlur={commitCustomRate}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    event.currentTarget.blur()
                  }
                  if (event.key === 'Escape') {
                    cancelCustom.current = true
                    setCustomRate(null)
                  }
                }}
              />
              <span className="flex h-[35px] items-center rounded-r-[6px] border-[0.5px] border-l-0 border-[#d9d9d9] bg-[#f8f7f4] px-2 text-xs text-navy">
                {rateUnit}
              </span>
            </div>
          ) : (
          <select
            className={`${inputClass} pay-line-control w-[12.75rem] shrink-0 pr-8 text-[#718daa] underline`}
            value={selected}
            disabled={locked}
            onChange={(event) => {
              if (event.target.value === '__change__') {
                setCustomRate(selected)
                return
              }
              onRateChange?.(event.target.value)
            }}
          >
            <option value="">Select rate</option>
            {rateOptions.map((option) => (
              <option key={option} value={option}>
                {formatRate(Number(option), rateUnit)}
              </option>
            ))}
            {!locked && onRateChange ? <option value="__change__">Change rate…</option> : null}
          </select>
          )}
        </>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {onReverse ? (
          <PortalMenu
            open={editOpen}
            width={280}
            trigger={
              <button
                type="button"
                className="flex size-[35px] shrink-0 items-center justify-center rounded-[6px] border-[0.5px] border-[#d9d9d9] bg-white text-navy hover:bg-cream"
                aria-label={`Edit ${label || 'pay'}`}
                onClick={() => setEditOpen((open) => !open)}
              >
                <Pencil size={14} />
              </button>
            }
          >
            <div className="flex items-center justify-between gap-3 px-3 py-2 text-xs text-navy">
              <span>Equivalent annual salary</span>
              <span className="font-semibold tabular-nums">{money(annualSalary ?? 0)}</span>
            </div>
            <MenuDivider />
            <MenuItem
              onClick={() => {
                setEditOpen(false)
                onReverse()
              }}
            >
              Reverse calculation
            </MenuItem>
          </PortalMenu>
        ) : null}
        <div className="flex w-[8.75rem] shrink-0">
          <span className="flex h-[35px] items-center rounded-l-[6px] border-[0.5px] border-r-0 border-[#d9d9d9] bg-white px-2 text-xs text-navy">
            £
          </span>
          <input
            readOnly={!totalEditable}
            className={`${inputClass} pay-line-control w-[6.25rem] shrink-0 rounded-l-none ${totalEditable ? 'bg-white' : 'bg-[#f8f7f4]'}`}
            value={total}
            placeholder=""
            disabled={locked}
            onChange={(event) => onTotalChange?.(event.target.value)}
            onBlur={onTotalBlur}
          />
        </div>
      </div>
    </div>
  )
}

function PayLineGroup({
  title,
  tone,
  children,
}: {
  title: string
  tone: 'pension' | 'addition' | 'deduction'
  children: ReactNode
}) {
  const styles = {
    pension: 'border-[#d9d9d9] bg-[#f8f7f4]',
    addition: 'border-[#c5d4ea] bg-[#f0f5fe]',
    deduction: 'border-[#f0c7c9] bg-[#fdf6f6]',
  }
  const titles = {
    pension: 'text-navy',
    addition: 'text-navy',
    deduction: 'text-brand',
  }
  return (
    <div className={`mt-3 rounded-[8px] border px-3 py-3 ${styles[tone]}`}>
      <p className={`mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] ${titles[tone]}`}>{title}</p>
      <div className="space-y-2">{children}</div>
    </div>
  )
}

function AmountRow({
  label,
  detail,
  value,
  locked,
  tone = 'addition',
  onChange,
  onBlur,
  onEdit,
  onRemove,
}: {
  label: string
  detail?: string
  value: string
  locked: boolean
  tone?: 'addition' | 'deduction'
  onChange: (value: string) => void
  onBlur?: (value: string) => void
  onEdit?: () => void
  onRemove?: () => void
}) {
  const deduction = tone === 'deduction'
  const actionClass = deduction
    ? 'border-[#f0c7c9] text-brand hover:bg-white'
    : 'border-[#c5d4ea] text-navy hover:bg-white'
  return (
    <div className={`flex items-center justify-between gap-3 text-xs ${deduction ? 'text-brand' : 'text-navy'}`}>
      <span className="min-w-0">
        <span className="block truncate">{label}</span>
        {detail ? <span className="mt-0.5 block text-[11px] text-[#607080]">{detail}</span> : null}
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        {!locked && onEdit ? (
          <button
            type="button"
            title={`Edit ${label} for this payslip`}
            aria-label={`Edit ${label} for this payslip`}
            className={`flex size-6 items-center justify-center rounded-[6px] border ${actionClass}`}
            onClick={onEdit}
          >
            <Pencil size={12} />
          </button>
        ) : null}
        {!locked && onRemove ? (
          <button
            type="button"
            title={`Remove ${label}`}
            aria-label={`Remove ${label}`}
            className={`flex size-6 items-center justify-center rounded-[6px] border ${actionClass}`}
            onClick={onRemove}
          >
            <Trash2 size={12} />
          </button>
        ) : null}
      <div className="flex shrink-0">
        <span
          className={`flex h-[25px] items-center rounded-l-[6px] border-[0.5px] border-r-0 px-2 ${
            deduction ? 'border-[#f0c7c9] bg-white' : 'border-[#c5d4ea] bg-white'
          }`}
        >
          {deduction ? '−£' : '+£'}
        </span>
        <input
          className={`h-[25px] w-[72px] rounded-r-[6px] border-[0.5px] bg-white px-2 text-right tabular-nums outline-none ${
            deduction ? 'border-[#f0c7c9]' : 'border-[#c5d4ea]'
          }`}
          value={value}
          disabled={locked}
          onChange={(event) => onChange(event.target.value)}
          onBlur={(event) => onBlur?.(event.target.value)}
        />
      </div>
      </div>
    </div>
  )
}
