'use client'

import { useRef, useState } from 'react'
import { AlertTriangle, Ban, CheckCircle2, ClipboardPaste, FileCheck2, Paperclip, History, Loader2, MapPin, Phone, Plus, ShieldAlert, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { HotelMapEmbed } from '@/components/hotel-map'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { DEFAULT_PAYMENT_DAYS, formatEUR } from '@/lib/format'
import { cityCurrency, currencyLabel, currencyMessage, eurGuide } from '@/lib/currency'
import { useFx, useMoneyText } from '@/components/money'
import { CUSTOM_CITY, cityOptions, isKnownCity } from '@/lib/i18n'
import { bankChanged, boardLabel, busAccessOf, formatIban, hotelInfoGaps, ibanValid, normalizeIban, rateBoard, vatLabel } from '@/lib/hotel-terms'
import { isShortMapsLink, parseMapsUrl } from '@/lib/maps'
import { DEFAULT_FEE_RATE, FEE_RATES, useApp } from '@/lib/store'
import type { BankChange, BusAccess, City, Hotel, HotelBank, HotelContact, HotelLocation, RoomType } from '@/lib/types'
import { cn } from '@/lib/utils'
import { HotelComments } from '@/components/hotel-info-dialog'
import { CustomCityInput, useCitiesInUse } from '@/components/city-input'
import { canonicalCity, cityNeedsReview } from '@/lib/city-match'
import { ChoiceButtons } from '@/components/choice-buttons'
import { HOTEL_MANAGERS } from '@/lib/hotel-managed'
import { downloadAttachment, uploadAttachment, validateAttachment } from '@/lib/attachments'
import { HotelReleaseSeasons, seasonsToSave, type SeasonDraft } from './hotel-release-seasons'
import { BAN_BRANDS, banChanges, parseCodes } from '@/lib/hotel-bans'
import { checkRates, cityTaxMode, hasRates, rateTermsChanged, termsKey, type RateProblem } from '@/lib/hotel-rates'

const EMAIL_PATTERN = /^\S+@\S+\.\S+$/

const ROOM_TYPES: { key: RoomType; label: string }[] = [
  { key: 'single', label: 'Single' },
  { key: 'twin', label: 'Twin' },
  { key: 'triple', label: 'Triple' },
]

function cleanRates(rates: Hotel['rates']): Hotel['rates'] {
  if (!rates) return undefined
  const entries = Object.entries(rates).filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v > 0)
  return entries.length ? (Object.fromEntries(entries) as Hotel['rates']) : undefined
}

const newContact = (): HotelContact => ({ id: `c-${crypto.randomUUID()}`, name: '', email: '', phone: '' })

const emptyHotel = (): Omit<Hotel, 'id'> => ({
  nameEs: '',
  // No city preselected: a hotel saved with the first city of the list by mistake is never offered where it is.
  city: '',
  stars: 4,
  contacts: [newContact()],
  feeRate: DEFAULT_FEE_RATE,
  busParking: true,
  notes: '',
  bank: emptyBank(),
  paymentDaysBefore: DEFAULT_PAYMENT_DAYS,
})

const emptyBank = (): HotelBank => ({ bankName: '', holder: '', iban: '', bic: '' })

function cleanBank(bank: HotelBank | undefined): HotelBank | undefined {
  if (!bank) return undefined
  const next = {
    bankName: bank.bankName.trim(),
    holder: bank.holder.trim(),
    iban: bank.iban.trim().toUpperCase(),
    bic: bank.bic.trim().toUpperCase(),
  }
  return Object.values(next).some(Boolean) ? next : undefined
}

const BUS_ACCESS: BusAccess[] = ['yes', 'paid', 'reserve', 'no']

/** Empty input → undefined, otherwise a non-negative number. */
const numOrUndef = (v: string) => (v === '' || !(Number(v) >= 0) ? undefined : Number(v))
const positive = (n: number | undefined) => (n != null && Number.isFinite(n) && n > 0 ? n : undefined)

function stamp(at: string, lang: 'ko' | 'es') {
  return new Date(at).toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES', { year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function HotelFormDialog({ hotel, onClose }: { hotel: Hotel | null; onClose: () => void }) {
  const { t, lang, profile, saveHotel } = useApp()
  const [form, setForm] = useState<Omit<Hotel, 'id'>>(() =>
    hotel
      ? {
          ...hotel,
          contacts: hotel.contacts.length ? hotel.contacts : [newContact()],
          bank: hotel.bank ?? emptyBank(),
          paymentDaysBefore: hotel.paymentDaysBefore ?? DEFAULT_PAYMENT_DAYS,
          busAccess: busAccessOf(hotel),
        }
      : emptyHotel(),
  )
  const bank = form.bank ?? emptyBank()
  const setBank = (patch: Partial<HotelBank>) => set('bank', { ...bank, ...patch })
  const [error, setError] = useState<string | null>(null)
  const [phoneVerified, setPhoneVerified] = useState(false)
  const [bankNote, setBankNote] = useState('')
  const savedBank = hotel?.bank
  const ibanTyped = normalizeIban(bank.iban)
  const ibanOk = ibanTyped ? ibanValid(ibanTyped) : null
  const bankIsChanging = bankChanged(savedBank, cleanBank(form.bank))
  const citiesInUse = useCitiesInUse()
  // A city already used elsewhere is in the list, so only a brand-new name needs the text field.
  const [customCity, setCustomCity] = useState(() => (hotel ? !isKnownCity(hotel.city) && !citiesInUse.includes(hotel.city) : false))
  const [cityNewOk, setCityNewOk] = useState(false)
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((p) => ({ ...p, [key]: value }))

  const [mapsInput, setMapsInput] = useState(hotel?.location?.mapsUrl ?? '')
  const [mapsStatus, setMapsStatus] = useState<'idle' | 'resolving' | 'invalid' | 'unresolved'>('idle')

  async function applyMapsLink(raw: string) {
    const text = raw.trim()
    if (mapsStatus === 'resolving' || text === (form.location?.mapsUrl ?? '')) return
    if (!text) {
      setMapsStatus('idle')
      return set('location', undefined)
    }
    let location: HotelLocation | null
    if (isShortMapsLink(text)) {
      setMapsStatus('resolving')
      try {
        const res = await fetch(`/api/maps/resolve?url=${encodeURIComponent(text)}`)
        const body = (await res.json()) as { url?: string }
        location = body.url ? parseMapsUrl(body.url) : null
        if (location) location.mapsUrl = text
        if (!location) return setMapsStatus('unresolved')
      } catch {
        return setMapsStatus('unresolved')
      }
    } else {
      location = parseMapsUrl(text)
      if (!location) return setMapsStatus('invalid')
    }
    setMapsStatus('idle')
    const placeName = location.placeName
    setForm((p) => ({ ...p, location, nameEs: !p.nameEs.trim() && placeName ? placeName : p.nameEs }))
  }

  const googleName = form.location?.placeName

  // Agencies that do not allow this hotel: one row per brand, codes still allowed typed as text.
  const [banText, setBanText] = useState<Record<string, string>>(() =>
    Object.fromEntries((hotel?.bans ?? []).map((b) => [b.brand, (b.except ?? []).join(', ')])),
  )
  const [otherBrand, setOtherBrand] = useState('')
  const banBrands = [...new Set([...BAN_BRANDS, ...(form.bans ?? []).map((b) => b.brand), ...Object.keys(banText)])]
  const banned = (brand: string) => (form.bans ?? []).some((b) => b.brand === brand)
  const toggleBan = (brand: string, on: boolean) => {
    const rest = (form.bans ?? []).filter((b) => b.brand !== brand)
    set('bans', on ? [...rest, { brand }] : rest)
    if (on) setBanText((p) => ({ ...p, [brand]: p[brand] ?? '' }))
  }

  // Rates are entered once here and reused for every group, so a change must state every term and be confirmed.
  const ratesInPlay = hasRates(form) && rateTermsChanged(form, hotel)
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null)
  const ratesConfirmed = confirmedKey === termsKey(form)
  const [taxChoice, setTaxChoice] = useState(() => cityTaxMode(hotel?.cityTax))
  // A Moroccan hotel's prices are dirhams: entered, stored and checked as such.
  const cur = cityCurrency(form.city)
  const money = useMoneyText()
  const fx = useFx()
  const rateCheck = ratesInPlay ? checkRates(form, ratesConfirmed, undefined, taxChoice, cur) : { problems: [] as RateProblem[], warnings: [] }
  const [tried, setTried] = useState(false)
  const showRate = (...codes: RateProblem['code'][]) => tried && rateCheck.problems.some((p) => codes.includes(p.code))
  const rateProblemText = (p: RateProblem) => {
    const P = t.rtProblem
    switch (p.code) {
      case 'rate':
        return P.rate(t.rtRoom[p.type])
      case 'rateLow':
        return currencyMessage((v) => P.rateLow(t.rtRoom[p.type], v), money(p.value, cur, lang), cur)
      case 'rateHigh':
        return currencyMessage((v) => P.rateHigh(t.rtRoom[p.type], v), money(p.value, cur, lang), cur)
      case 'vat':
        return cur === 'MAD' ? P.vatMA : P.vat
      default:
        return currencyLabel(P[p.code], cur)
    }
  }
  const evidenceRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const termsRef = useRef<HTMLInputElement>(null)
  const [seasons, setSeasons] = useState<SeasonDraft[]>(() => hotel?.releaseSeasons ?? [])
  async function attachEvidence(file: File | undefined, key: 'ratesEvidence' | 'termsEvidence' = 'ratesEvidence') {
    if (!file) return
    const problem = validateAttachment(file, 'evidence')
    if (problem) return void toast.error(problem === 'type' ? t.evidenceFileError : t.errFileSize)
    setUploading(true)
    try {
      set(key, await uploadAttachment(file, 'evidence'))
      toast.success(t.rtEvidenceAttached)
    } catch {
      toast.error(t.uploadFailed)
    } finally {
      setUploading(false)
    }
  }


  const updateContact = (id: string, patch: Partial<HotelContact>) =>
    set(
      'contacts',
      form.contacts.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    )
  const removeContact = (id: string) => set('contacts', form.contacts.filter((c) => c.id !== id))

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const contacts = form.contacts
      .map((c) => ({ ...c, name: c.name.trim(), email: c.email.trim(), phone: c.phone.trim() }))
      .filter((c) => c.name || c.email || c.phone)
    if (!form.nameEs.trim()) return setError(t.errHotelName)
    if (!form.city.trim()) return setError(t.errCity)
    if (customCity && !cityNewOk && cityNeedsReview(form.city, citiesInUse)) return setError(t.errCityReview)
    if (contacts.some((c) => c.email && !EMAIL_PATTERN.test(c.email))) return setError(t.errContactEmail)
    const nextBank = cleanBank(form.bank)
    if (bankIsChanging && !phoneVerified) return setError(t.errBankPhone)
    if (ratesInPlay && rateCheck.problems.length) {
      setTried(true)
      return setError(`${t.rtMissing}: ${rateCheck.problems.map(rateProblemText).join(' · ')}`)
    }
    const bankHistory = [...(hotel?.bankHistory ?? [])]
    if (nextBank?.iban && (bankIsChanging || !savedBank?.iban)) {
      const entry: BankChange = {
        at: new Date().toISOString(),
        byId: profile.id,
        byName: profile.fullName || profile.email,
        before: savedBank?.iban ? savedBank : undefined,
        after: { ...nextBank, iban: formatIban(nextBank.iban) },
        phoneVerified: bankIsChanging ? phoneVerified : false,
        note: bankNote.trim() || undefined,
      }
      bankHistory.push(entry)
    }
    const now = new Date().toISOString()
    const who = profile.fullName || profile.email
    const savedBans = (form.bans ?? []).map((b) => {
      const except = parseCodes(banText[b.brand] ?? '', b.brand)
      const before = hotel?.bans?.find((x) => x.brand === b.brand)
      const same = before && (before.except ?? []).join(',') === except.join(',')
      return same ? before : { brand: b.brand, except: except.length ? except : undefined, at: now, by: who }
    })
    const banHistory = [...(hotel?.banHistory ?? []), ...banChanges(hotel?.bans, savedBans, now, who)]
    const every = positive(form.foc?.every)
    const free = positive(form.foc?.free)
    const busAccess = form.busAccess ?? 'yes'
    const saved: Hotel = {
      ...form,
      nameEs: form.nameEs.trim(),
      address: form.address?.trim() || undefined,
      phone: form.phone?.trim() || undefined,
      city: canonicalCity(form.city, citiesInUse),
      contacts,
      bank: nextBank ? { ...nextBank, iban: ibanValid(nextBank.iban) ? formatIban(nextBank.iban) : nextBank.iban } : undefined,
      bankHistory: bankHistory.length ? bankHistory : undefined,
      rates: cleanRates(form.rates),
      ratesValidFrom: form.ratesValidFrom || undefined,
      ratesValidTo: form.ratesValidTo || undefined,
      breakfastPrice: positive(form.breakfastPrice),
      ratesMailUrl: form.ratesMailUrl?.trim() || undefined,
      ...(ratesInPlay ? { ratesUpdatedAt: new Date().toISOString(), ratesUpdatedBy: profile.fullName || profile.email } : {}),
      releaseDays: form.releaseDays == null ? undefined : Math.max(0, Math.round(form.releaseDays)),
      releaseSeasons: seasonsToSave(seasons),
      depositPercent: form.depositPercent != null && form.depositPercent > 0 && form.depositPercent <= 100 ? form.depositPercent : undefined,
      cancellationPolicy: form.cancellationPolicy?.trim() || undefined,
      // 0 = this city has no tax: stored, so the sheet counts as filled in.
      cityTax: form.cityTax?.amount != null && form.cityTax.amount >= 0
        ? { amount: form.cityTax!.amount, maxNights: positive(form.cityTax!.maxNights), included: form.cityTax!.included || undefined }
        : undefined,
      foc:
        every && free
          ? {
              every: Math.round(every),
              free: Math.round(free),
              ...(form.foc?.basis === 'persons' ? { basis: 'persons' as const } : {}),
              ...(form.foc?.roomType && form.foc.roomType !== 'single' ? { roomType: form.foc.roomType } : {}),
              note: form.foc?.note?.trim() || undefined,
            }
          : undefined,
      // "No FOC" is a choice: it fills the field, an empty one is still missing.
      focNone: !(every && free) && form.focNone ? true : undefined,
      busAccess,
      busParking: busAccess !== 'no',
      busNote: form.busNote?.trim() || undefined,
      breakfastFrom: form.breakfastFrom || undefined,
      breakfastTo: form.breakfastTo || undefined,
      dinnerFrom: form.dinnerFrom || undefined,
      dinnerTo: form.dinnerTo || undefined,
      dinnerPrice: positive(form.dinnerPrice),
      dinnerMenu: form.dinnerMenu || undefined,
      paymentDaysBefore: Math.max(0, Math.round(form.paymentDaysBefore ?? DEFAULT_PAYMENT_DAYS)),
      bans: savedBans.length ? savedBans : undefined,
      banHistory: banHistory.length ? banHistory : undefined,
      // City and stars were checked in this form.
      unverified: undefined,
      id: hotel?.id ?? `h-${Date.now()}`,
    }
    saveHotel(saved)
    if (hotelInfoGaps(saved).length) toast.warning(t.hotelSavedIncomplete)
    else toast.success(t.hotelSaved)
    onClose()
  }

  const cityItems = [
    ...cityOptions(lang, citiesInUse),
    { value: CUSTOM_CITY, label: t.customCity },
  ]
  const starItems = [3, 4, 5].map((s) => ({ value: String(s), label: `${s}${t.starsSuffix}` }))
  const rateItems = FEE_RATES.map((r) => ({ value: String(r), label: formatEUR(r, lang) }))
  const busLabel: Record<BusAccess, string> = { yes: t.busYes, paid: t.busPaid, reserve: t.busReserve, no: t.busNo }
  const busItems = BUS_ACCESS.map((b) => ({ value: b, label: busLabel[b] }))
  const ex = (v: string) => `${t.examplePh}${v}`

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{hotel ? t.editHotel : t.addHotel}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground text-pretty">{t.requiredForBookingHint}</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="h-maps">{t.mapsLink}</Label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <MapPin
                    className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    id="h-maps"
                    type="url"
                    inputMode="url"
                    placeholder="https://maps.app.goo.gl/…"
                    value={mapsInput}
                    onChange={(e) => setMapsInput(e.target.value)}
                    onPaste={(e) => {
                      const pasted = e.clipboardData.getData('text')
                      e.preventDefault()
                      setMapsInput(pasted.trim())
                      void applyMapsLink(pasted)
                    }}
                    onBlur={() => void applyMapsLink(mapsInput)}
                    aria-invalid={mapsStatus === 'invalid' || mapsStatus === 'unresolved' || undefined}
                    aria-describedby="h-maps-hint"
                    className="pl-8"
                  />
                </div>
                {form.location && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={t.removeLocation}
                    onClick={() => {
                      setMapsInput('')
                      setMapsStatus('idle')
                      set('location', undefined)
                    }}
                  >
                    <X />
                  </Button>
                )}
              </div>
              <p id="h-maps-hint" className="text-xs text-muted-foreground" aria-live="polite">
                {mapsStatus === 'resolving' ? (
                  <span className="inline-flex items-center gap-1">
                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                    {t.mapsResolving}
                  </span>
                ) : mapsStatus === 'invalid' ? (
                  <span className="text-destructive">{t.mapsInvalid}</span>
                ) : mapsStatus === 'unresolved' ? (
                  <span className="text-destructive">{t.mapsUnresolved}</span>
                ) : form.location && form.location.lat == null ? (
                  t.mapsNoPin
                ) : (
                  t.mapsLinkHint
                )}
              </p>
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="h-name-es">{t.hotelNameEs} *</Label>
              <Input id="h-name-es" value={form.nameEs} onChange={(e) => set('nameEs', e.target.value)} />
              {googleName && googleName !== form.nameEs.trim() && (
                <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span>
                    {t.googleName}: <span className="font-medium text-foreground">{googleName}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => set('nameEs', googleName)}
                    className="text-brand hover:underline focus-visible:underline focus-visible:outline-none"
                  >
                    {t.useGoogleName}
                  </button>
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="h-address">{t.hotelAddress} *</Label>
              <Input
                id="h-address"
                value={form.address ?? ''}
                placeholder={ex('Calle Mayor 1, 28013 Madrid')}
                autoComplete="off"
                onChange={(e) => set('address', e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="h-phone">{t.hotelPhone} *</Label>
              <Input
                id="h-phone"
                type="tel"
                inputMode="tel"
                value={form.phone ?? ''}
                placeholder={ex('+34 910 00 00 00')}
                autoComplete="off"
                aria-describedby="h-phone-hint"
                onChange={(e) => set('phone', e.target.value)}
              />
              <p id="h-phone-hint" className="text-xs text-muted-foreground">
                {t.hotelContactHint}
              </p>
            </div>
            {form.location && <HotelMapEmbed hotel={form} className="sm:col-span-2" />}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="h-city">{t.city}</Label>
              <Select
                items={cityItems}
                value={customCity ? CUSTOM_CITY : form.city}
                onValueChange={(v) => {
                  if (!v) return
                  if (v === CUSTOM_CITY) {
                    setCustomCity(true)
                    set('city', '')
                  } else {
                    setCustomCity(false)
                    set('city', v as City)
                  }
                }}
              >
                <SelectTrigger id="h-city" className="w-full" aria-invalid={(error === t.errCity && !form.city) || undefined}>
                  <SelectValue placeholder={t.hotelCityChoose} />
                </SelectTrigger>
                <SelectContent>
                  {cityItems.map((item) => (
                    <SelectItem
                      key={item.value}
                      value={item.value}
                      className={item.value === CUSTOM_CITY ? 'border-t font-medium' : undefined}
                    >
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {customCity && (
                <>
                  <Label htmlFor="h-city-custom" className="sr-only">
                    {t.customCity}
                  </Label>
                  <CustomCityInput
                    id="h-city-custom"
                    value={form.city}
                    placeholder={t.customCityPlaceholder}
                    onChange={(text) => set('city', text)}
                    onPick={(city) => {
                      setCustomCity(false)
                      set('city', city)
                    }}
                    confirmedNew={cityNewOk}
                    onConfirmNew={setCityNewOk}
                  />
                </>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="h-stars">{t.grade}</Label>
              <Select items={starItems} value={String(form.stars)} onValueChange={(v) => v && set('stars', Number(v))}>
                <SelectTrigger id="h-stars" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {starItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="h-fee">{t.feeRateLabel}</Label>
              <Select
                items={rateItems}
                value={String(form.feeRate)}
                onValueChange={(v) => v && set('feeRate', Number(v))}
              >
                <SelectTrigger id="h-fee" className="w-full font-mono">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {rateItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="h-bus">{t.busAccess}</Label>
              <Select items={busItems} value={form.busAccess ?? 'yes'} onValueChange={(v) => v && set('busAccess', v as BusAccess)}>
                <SelectTrigger id="h-bus" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {busItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="h-bus-note">{t.busNote}</Label>
              <Input
                id="h-bus-note"
                value={form.busNote ?? ''}
                placeholder={t.busNotePh}
                onChange={(e) => set('busNote', e.target.value)}
              />
            </div>
            <fieldset className="flex flex-col gap-2.5 rounded-lg border p-3 sm:col-span-2">
              <legend className="px-1 text-sm font-medium">{t.hotelMeals}</legend>
              {(['breakfast', 'dinner'] as const).map((meal) => (
                <div key={meal} className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="w-20 font-medium">{meal === 'breakfast' ? t.breakfastTime : t.dinnerTime}</span>
                  <Input
                    type="time"
                    aria-label={`${meal === 'breakfast' ? t.breakfastTime : t.dinnerTime} ①`}
                    value={form[`${meal}From`] ?? ''}
                    onChange={(e) => set(`${meal}From`, e.target.value)}
                    className="w-32 font-mono"
                  />
                  <span aria-hidden="true">–</span>
                  <Input
                    type="time"
                    aria-label={`${meal === 'breakfast' ? t.breakfastTime : t.dinnerTime} ②`}
                    value={form[`${meal}To`] ?? ''}
                    onChange={(e) => set(`${meal}To`, e.target.value)}
                    className="w-32 font-mono"
                  />
                </div>
              ))}
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="h-dinner-price" className="text-xs">
                    {currencyLabel(t.dinnerPrice, cur)}
                  </Label>
                  <Input
                    id="h-dinner-price"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.5"
                    value={form.dinnerPrice ?? ''}
                    placeholder={cur === 'MAD' ? 'MAD' : '€'}
                    onChange={(e) => set('dinnerPrice', e.target.value === '' ? undefined : Number(e.target.value))}
                    className="font-mono"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <span id="h-dinner-menu" className="text-xs font-medium">
                    {t.dinnerMenu}
                  </span>
                  <div role="radiogroup" aria-labelledby="h-dinner-menu" className="flex gap-1">
                    {(['buffet', 'course'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={form.dinnerMenu === m}
                        onClick={() => set('dinnerMenu', form.dinnerMenu === m ? undefined : m)}
                        className={cn(
                          'h-9 flex-1 rounded-md border px-3 text-sm transition-colors',
                          form.dinnerMenu === m ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
                        )}
                      >
                        {t[`dinnerMenu_${m}`]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </fieldset>
            <Label className="flex items-center gap-2 rounded-md border border-brand/40 bg-brand/5 px-3 py-2 font-medium sm:col-span-2">
              <Checkbox checked={Boolean(form.parador)} onCheckedChange={(checked) => set('parador', Boolean(checked))} />
              {t.paradorCheck}
            </Label>
            <div className="flex flex-col gap-1 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 sm:col-span-2">
              <span className="text-xs font-medium">{t.managedBy}</span>
              <ChoiceButtons
                size="xs"
                label={t.managedBy}
                value={form.managedBy ?? 'none'}
                onChange={(v) => setForm((f) => ({ ...f, managedBy: v === 'none' ? undefined : v }))}
                options={[{ value: 'none' as const, label: t.managedNone }, ...HOTEL_MANAGERS.map((m) => ({ value: m, label: m }))]}
              />
              <p className="text-[11px] text-muted-foreground">{t.managedByHint}</p>
            </div>
          </div>

          <fieldset className={cn('flex flex-col gap-2 rounded-lg border p-3', form.bans?.length && 'border-destructive/60 bg-destructive/5')}>
            <legend className="flex items-center gap-1.5 px-1 text-sm font-medium">
              <Ban className="size-4 text-destructive" aria-hidden="true" />
              {t.banTitle}
            </legend>
            <p className="text-[11px] text-muted-foreground">{t.banHint}</p>
            <ul className="flex flex-col gap-2">
              {banBrands.map((brand) => (
                <li key={brand} className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <Checkbox checked={banned(brand)} onCheckedChange={(on) => toggleBan(brand, on === true)} />
                    {t.banFor(brand)}
                  </label>
                  {banned(brand) && (
                    <Input
                      aria-label={`${brand} · ${t.banExcept}`}
                      placeholder={t.banExcept}
                      value={banText[brand] ?? ''}
                      onChange={(e) => setBanText((p) => ({ ...p, [brand]: e.target.value }))}
                      className="h-8 min-w-48 flex-1 font-mono text-xs uppercase"
                    />
                  )}
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-2">
              <Input
                aria-label={t.banOtherBrand}
                placeholder={t.banOtherBrand}
                value={otherBrand}
                onChange={(e) => setOtherBrand(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
                className="h-8 w-60 font-mono text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={otherBrand.length < 2 || banBrands.includes(otherBrand)}
                onClick={() => {
                  toggleBan(otherBrand, true)
                  setOtherBrand('')
                }}
              >
                <Plus aria-hidden="true" />
                {t.banAdd}
              </Button>
            </div>
            {hotel?.banHistory?.length ? (
              <details className="text-[11px] text-muted-foreground">
                <summary className="cursor-pointer">{t.banHistory}</summary>
                <ul className="mt-1 flex flex-col gap-0.5">
                  {hotel.banHistory
                    .slice()
                    .reverse()
                    .map((c, i) => (
                      <li key={i}>
                        {stamp(c.at, lang)} · {c.by} · {c.brand} {t.banAction[c.action]}
                        {c.except?.length ? ` (${c.except.join(', ')} ${t.banExceptWord})` : ''}
                      </li>
                    ))}
                </ul>
              </details>
            ) : null}
          </fieldset>

          <fieldset className="flex flex-col gap-2 rounded-lg border p-3" aria-describedby="h-rates-hint">
            <legend className="px-1 text-sm font-medium">{currencyLabel(t.hotelDefaultRates, cur)}</legend>
            {cur === 'MAD' && (
              <p data-testid="mad-notice" className="rounded-md bg-brand/10 px-2.5 py-1.5 text-xs font-medium text-brand">
                {t.madNotice}
              </p>
            )}
            <div className="grid grid-cols-3 gap-2">
              {ROOM_TYPES.map(({ key, label }) => {
                const bad = rateCheck.problems.some((p) => 'type' in p && p.type === key && (p.code !== 'rate' || tried))
                return (
                  <div key={key} className="flex flex-col gap-1">
                    <Label htmlFor={`h-rate-${key}`} className="text-xs text-muted-foreground">
                      {key === 'twin' ? t.twinIncludesDouble : label}
                    </Label>
                    <Input
                      id={`h-rate-${key}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.01"
                      placeholder={cur === 'MAD' ? 'MAD' : '€'}
                      value={form.rates?.[key] ?? ''}
                      onChange={(e) => {
                        const value = Number(e.target.value)
                        set('rates', { ...form.rates, [key]: e.target.value && value >= 0 ? value : undefined })
                      }}
                      aria-invalid={bad || undefined}
                      className="font-mono"
                    />
                    {cur === 'MAD' && form.rates?.[key] != null && (
                      <span className="text-[10px] text-muted-foreground">{eurGuide(form.rates[key]!, fx, lang)}</span>
                    )}
                  </div>
                )
              })}
            </div>
            <p id="h-rates-hint" className="text-[11px] text-muted-foreground">
              {t.hotelDefaultRatesHint}
            </p>
            {ratesInPlay && <p className="rounded-md bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary">{t.rtRequiredNote}</p>}
            <div className="grid grid-cols-1 gap-3 border-t pt-2 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <span className={cn('text-xs font-medium', showRate('season', 'seasonOrder', 'seasonPast') && 'text-destructive')}>{t.ratesSeason}</span>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="date"
                    aria-label={`${t.ratesSeason} · ${t.dateFrom}`}
                    value={form.ratesValidFrom ?? ''}
                    onChange={(e) => set('ratesValidFrom', e.target.value || undefined)}
                    aria-invalid={showRate('season', 'seasonOrder', 'seasonPast') || undefined}
                    className="h-8 min-w-0 font-mono text-xs"
                  />
                  <span aria-hidden="true">–</span>
                  <Input
                    type="date"
                    aria-label={`${t.ratesSeason} · ${t.dateTo}`}
                    value={form.ratesValidTo ?? ''}
                    min={form.ratesValidFrom}
                    onChange={(e) => set('ratesValidTo', e.target.value || undefined)}
                    aria-invalid={showRate('season', 'seasonOrder', 'seasonPast') || undefined}
                    className="h-8 min-w-0 font-mono text-xs"
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">{t.ratesSeasonHint}</p>
              </div>
              <div className="flex flex-col gap-1">
                <span className={cn('text-xs font-medium', showRate('breakfast', 'breakfastPrice') && 'text-destructive')}>{t.ratesBasis}</span>
                <ChoiceButtons
                  size="xs"
                  label={t.ratesBasis}
                  value={rateBoard(form)}
                  invalid={showRate('breakfast')}
                  onChange={(v) => setForm((f) => ({ ...f, ratesIncludeBreakfast: v !== 'ro', ratesIncludeDinner: v === 'hb' || undefined }))}
                  options={[
                    { value: 'bb', label: t.ratesBB },
                    { value: 'hb', label: t.ratesHB },
                    { value: 'ro', label: t.ratesRO },
                  ]}
                />
                {form.ratesIncludeBreakfast === false && (
                  <Label className="flex items-center gap-2 text-[11px] font-normal">
                    {t.breakfastPrice}
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.5"
                      placeholder={cur === 'MAD' ? 'MAD' : '€'}
                      value={form.breakfastPrice ?? ''}
                      onChange={(e) => set('breakfastPrice', numOrUndef(e.target.value))}
                      aria-invalid={showRate('breakfastPrice') || undefined}
                      className="h-8 w-20 font-mono"
                    />
                  </Label>
                )}
              </div>
              <div className="flex flex-col gap-1">
                <span className={cn('text-xs font-medium', showRate('vat') && 'text-destructive')}>{vatLabel(form, t)}</span>
                <ChoiceButtons
                  size="xs"
                  label={vatLabel(form, t)}
                  value={form.ratesIncludeVat == null ? undefined : form.ratesIncludeVat ? 'included' : 'extra'}
                  invalid={showRate('vat')}
                  onChange={(v) => set('ratesIncludeVat', v === 'included')}
                  options={[
                    { value: 'included', label: t.rtIncluded },
                    { value: 'extra', label: t.rtExtra },
                  ]}
                />
              </div>
              <div className="flex flex-col gap-1">
                <span className={cn('text-xs font-medium', showRate('cityTax', 'cityTaxAmount') && 'text-destructive')}>{t.cityTax}</span>
                <ChoiceButtons
                  size="xs"
                  label={t.cityTax}
                  value={taxChoice}
                  invalid={showRate('cityTax')}
                  onChange={(mode) => {
                    setTaxChoice(mode)
                    const maxNights = form.cityTax?.maxNights
                    const amount = taxChoice === 'none' ? 0 : (form.cityTax?.amount ?? 0)
                    set('cityTax', mode === 'none' ? { amount: 0, maxNights } : { amount, maxNights, included: mode === 'included' || undefined })
                  }}
                  options={[
                    { value: 'included', label: t.rtIncluded },
                    { value: 'extra', label: t.rtExtra },
                    { value: 'none', label: t.rtNone },
                  ]}
                />
                {form.cityTax && taxChoice && taxChoice !== 'none' && (
                  <div className="flex flex-wrap items-center gap-3">
                    <Label className="flex items-center gap-2 text-[11px] font-normal">
                      {currencyLabel(t.rtCityTaxAmount, cur)}
                      <Input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="0.05"
                        placeholder={cur === 'MAD' ? 'MAD' : '€'}
                        value={form.cityTax.amount || ''}
                        onChange={(e) => set('cityTax', { ...form.cityTax!, amount: numOrUndef(e.target.value) ?? 0 })}
                        aria-invalid={showRate('cityTaxAmount') || undefined}
                        className="h-8 w-20 font-mono"
                      />
                    </Label>
                    <Label className="flex items-center gap-2 text-[11px] font-normal">
                      {t.cityTaxMaxNights}
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={form.cityTax.maxNights ?? ''}
                        onChange={(e) => set('cityTax', { ...form.cityTax!, maxNights: numOrUndef(e.target.value) })}
                        className="h-8 w-16 font-mono"
                      />
                    </Label>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1.5 border-t pt-2">
              <span className={cn('text-xs font-medium', showRate('evidence') && 'text-destructive')}>{t.rtEvidence}</span>
              <p className="text-[11px] text-muted-foreground">{t.rtEvidenceHint}</p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={evidenceRef}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  className="sr-only"
                  aria-label={t.rtEvidence}
                  onChange={(e) => {
                    void attachEvidence(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
                <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => evidenceRef.current?.click()}>
                  <Paperclip aria-hidden="true" />
                  {t.rtEvidencePick}
                </Button>
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={t.rtEvidencePaste}
                  onPaste={(e) => {
                    const file = [...e.clipboardData.items].find((i) => i.type.startsWith('image/'))?.getAsFile()
                    if (!file) return
                    e.preventDefault()
                    const ext = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1] || 'png'
                    void attachEvidence(new File([file], `tarifas-${new Date().toISOString().slice(0, 10)}.${ext}`, { type: file.type }))
                  }}
                  className="flex min-w-40 flex-1 items-center justify-center gap-1.5 rounded-md border-2 border-dashed px-3 py-1.5 text-xs text-muted-foreground focus:border-primary focus:bg-secondary/50 focus:outline-none"
                >
                  <ClipboardPaste className="size-3.5" aria-hidden="true" />
                  {t.rtEvidencePaste}
                </div>
              </div>
              {form.ratesEvidence && (
                <button
                  type="button"
                  onClick={() => form.ratesEvidence && void downloadAttachment(form.ratesEvidence)}
                  className="flex w-fit items-center gap-1 text-xs font-medium text-success hover:underline"
                >
                  <FileCheck2 className="size-3.5" aria-hidden="true" />
                  {form.ratesEvidence.name}
                </button>
              )}
              {!form.ratesEvidence && hasRates(form) && !ratesInPlay && (
                <p className="text-[11px] font-medium text-warning-foreground">{t.rtOldNoProof}</p>
              )}
              <Label htmlFor="h-rates-mail" className="mt-1 text-xs">
                {t.rtMailUrl}
              </Label>
              <Input
                id="h-rates-mail"
                type="url"
                inputMode="url"
                placeholder="https://outlook.office.com/mail/…"
                value={form.ratesMailUrl ?? ''}
                onChange={(e) => set('ratesMailUrl', e.target.value || undefined)}
                aria-invalid={showRate('mailUrl') || undefined}
                className="h-8 text-xs"
              />
              <p className="text-[11px] text-muted-foreground">{t.rtMailUrlHint}</p>
              {hotel?.ratesUpdatedAt && (
                <p className="text-[11px] text-muted-foreground">{t.rtUpdated(stamp(hotel.ratesUpdatedAt, lang), hotel.ratesUpdatedBy ?? '')}</p>
              )}
            </div>

            {ratesInPlay && (
              <section aria-label={t.rtSummary} className="flex flex-col gap-1.5 rounded-md border-2 border-primary/30 bg-secondary/40 p-2.5">
                <h3 className="text-xs font-semibold">{t.rtSummary}</h3>
                <p className="font-mono text-xs">
                  {ROOM_TYPES.filter(({ key }) => form.rates?.[key])
                    .map(({ key }) => `${t.rtRoom[key]} ${money(form.rates![key]!, cur, lang)}`)
                    .join(' · ')}{' '}
                  <span className="font-sans text-muted-foreground">({t.rtPerRoom})</span>
                </p>
                <p className="text-xs">
                  {[
                    form.ratesValidFrom && form.ratesValidTo ? `${form.ratesValidFrom} – ${form.ratesValidTo}` : '—',
                    form.ratesIncludeBreakfast == null
                      ? `${t.ratesBasis}: —`
                      : form.ratesIncludeBreakfast
                        ? boardLabel(rateBoard(form)!, t)
                        : `${t.ratesRO}${form.breakfastPrice ? ` · ${t.breakfastPrice} ${money(form.breakfastPrice, cur, lang)}` : ''}`,
                    `${vatLabel(form, t)}: ${form.ratesIncludeVat == null ? '—' : form.ratesIncludeVat ? t.rtIncluded : t.rtExtra}`,
                    `${t.cityTax}: ${(() => {
                      const mode = taxChoice
                      if (!mode) return '—'
                      if (mode === 'none') return t.rtNone
                      const amount = form.cityTax?.amount ? ` ${money(form.cityTax.amount, cur, lang)}` : ''
                      return `${mode === 'included' ? t.rtIncluded : t.rtExtra}${amount}`
                    })()}`,
                  ].join(' · ')}
                </p>
                {rateCheck.warnings.map((w) => (
                  <p key={w.code} className="flex items-center gap-1 text-xs font-semibold text-warning-foreground">
                    <AlertTriangle className="size-3.5" aria-hidden="true" />
                    {t.rtWarn[w.code]}
                  </p>
                ))}
                <label className="flex items-start gap-2 text-xs font-medium">
                  <Checkbox
                    checked={ratesConfirmed}
                    onCheckedChange={(on) => setConfirmedKey(on ? termsKey(form) : null)}
                    aria-invalid={showRate('confirm') || undefined}
                    className="mt-0.5"
                  />
                  {t.rtConfirm}
                </label>
                <span className="text-[11px] text-muted-foreground">{t.rtConfirmReset}</span>
              </section>
            )}
            {ratesInPlay && (tried || rateCheck.problems.some((p) => p.code === 'rateLow' || p.code === 'rateHigh')) && rateCheck.problems.length > 0 && (
              <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <p className="font-semibold">{t.rtMissing}</p>
                <ul className="list-inside list-disc">
                  {rateCheck.problems.map((p, i) => (
                    <li key={i}>{rateProblemText(p)}</li>
                  ))}
                </ul>
              </div>
            )}
          </fieldset>

          <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">{t.termsSection}</legend>
            <div className="flex flex-col gap-1">
              <Label htmlFor="h-release" className="text-xs">
                {t.hsUsualRelease}
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="h-release"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={180}
                  value={form.releaseDays ?? ''}
                  onChange={(e) => set('releaseDays', numOrUndef(e.target.value))}
                  className="w-24 font-mono"
                  aria-describedby="h-release-hint"
                />
                <span className="text-xs text-muted-foreground">{t.daysBeforeCheckIn}</span>
              </div>
              <p id="h-release-hint" className="text-[11px] text-muted-foreground">
                {t.releaseDaysHint}
              </p>
            </div>
            <HotelReleaseSeasons rows={seasons} onChange={setSeasons} />
            <div className="flex flex-col gap-1">
              <Label htmlFor="h-deposit" className="text-xs">
                {t.hsDeposit}
              </Label>
              <div className="flex items-center gap-1 text-xs">
                <Input
                  id="h-deposit"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={100}
                  value={form.depositPercent ?? ''}
                  onChange={(e) => set('depositPercent', numOrUndef(e.target.value))}
                  className="w-20 font-mono"
                />
                %
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="h-cancel-policy" className="text-xs">
                {t.cancellationPolicy}
              </Label>
              <Textarea
                id="h-cancel-policy"
                rows={5}
                value={form.cancellationPolicy ?? ''}
                placeholder={t.hsTermsPh}
                onChange={(e) => set('cancellationPolicy', e.target.value)}
                className="max-h-80 min-h-28 overflow-y-auto text-sm"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium">{t.hsTermsFile}</span>
              <input
                ref={termsRef}
                type="file"
                accept="application/pdf,image/*"
                className="sr-only"
                aria-label={t.hsTermsFile}
                onChange={(e) => {
                  void attachEvidence(e.target.files?.[0], 'termsEvidence')
                  e.target.value = ''
                }}
              />
              <Button type="button" size="xs" variant="outline" disabled={uploading} onClick={() => termsRef.current?.click()}>
                <Paperclip aria-hidden="true" />
                {t.hsTermsAttach}
              </Button>
              {form.termsEvidence && (
                <button
                  type="button"
                  onClick={() => form.termsEvidence && void downloadAttachment(form.termsEvidence)}
                  className="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
                >
                  <FileCheck2 className="size-3.5" aria-hidden="true" />
                  {form.termsEvidence.name}
                </button>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium">{t.foc} *</span>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2 text-[11px]">
                  {t.focBasis}
                  <ChoiceButtons
                    size="xs"
                    label={t.focBasis}
                    value={form.focNone ? 'none' : form.foc ? (form.foc.basis ?? 'rooms') : undefined}
                    onChange={(v) => {
                      if (v === 'none') {
                        set('focNone', true)
                        set('foc', undefined)
                      } else {
                        set('focNone', undefined)
                        set('foc', { every: form.foc?.every ?? 0, free: form.foc?.free ?? 0, ...form.foc, basis: v })
                      }
                    }}
                    options={[
                      { value: 'none', label: t.focBasisNone },
                      { value: 'rooms', label: t.focBasisRooms },
                      { value: 'persons', label: t.focBasisPersons },
                    ]}
                  />
                </div>
                {form.foc && (
                  <>
                <Label className="flex items-center gap-2 text-[11px] font-normal">
                  {t.focEvery}
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={form.foc?.every || ''}
                    onChange={(e) => set('foc', { free: form.foc?.free ?? 0, ...form.foc, every: numOrUndef(e.target.value) ?? 0 })}
                    className="h-8 w-16 font-mono"
                  />
                </Label>
                <Label className="flex items-center gap-2 text-[11px] font-normal">
                  {t.focFree}
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={form.foc?.free || ''}
                    onChange={(e) => set('foc', { every: form.foc?.every ?? 0, ...form.foc, free: numOrUndef(e.target.value) ?? 0 })}
                    className="h-8 w-16 font-mono"
                  />
                </Label>
                  </>
                )}
              </div>
              {form.foc && (
              <div className="flex items-center gap-2 text-[11px]">
                {t.focRoomType}
                <ChoiceButtons
                  size="xs"
                  label={t.focRoomType}
                  value={form.foc?.roomType ?? 'single'}
                  onChange={(v) => set('foc', { every: form.foc?.every ?? 0, free: form.foc?.free ?? 0, ...form.foc, roomType: v })}
                  options={(['single', 'twin', 'triple'] as const).map((k) => ({ value: k, label: t.rtRoom[k] }))}
                />
              </div>
              )}
              <p className="text-[11px] text-muted-foreground">{t.focHint}</p>
              {form.foc && (
                <>
              <Label htmlFor="h-foc-note" className="sr-only">
                {t.focNote}
              </Label>
              <Input
                id="h-foc-note"
                value={form.foc?.note ?? ''}
                placeholder={t.focNote}
                onChange={(e) => set('foc', { every: form.foc?.every ?? 0, free: form.foc?.free ?? 0, ...form.foc, note: e.target.value })}
                className="h-8 text-xs"
              />
                </>
              )}
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-2 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">{t.contacts} *</legend>
            {form.contacts.map((c, i) => (
              <div key={c.id} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.3fr_1fr_auto] sm:items-end">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`${c.id}-name`} className={i > 0 ? 'sm:sr-only' : 'text-xs text-muted-foreground'}>
                    {t.contactName}
                  </Label>
                  <Input
                    id={`${c.id}-name`}
                    value={c.name}
                    onChange={(e) => updateContact(c.id, { name: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`${c.id}-email`} className={i > 0 ? 'sm:sr-only' : 'text-xs text-muted-foreground'}>
                    {t.salesEmail} *
                  </Label>
                  <Input
                    id={`${c.id}-email`}
                    type="email"
                    value={c.email}
                    placeholder={ex('grupos@hotel.es')}
                    onChange={(e) => updateContact(c.id, { email: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`${c.id}-phone`} className={i > 0 ? 'sm:sr-only' : 'text-xs text-muted-foreground'}>
                    {t.salesPhone}
                  </Label>
                  <Input
                    id={`${c.id}-phone`}
                    type="tel"
                    value={c.phone}
                    placeholder={ex('+34 900 000 000')}
                    className="font-mono"
                    onChange={(e) => updateContact(c.id, { phone: e.target.value })}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t.removeContact}
                  disabled={form.contacts.length === 1}
                  onClick={() => removeContact(c.id)}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              onClick={() => set('contacts', [...form.contacts, newContact()])}
            >
              <Plus aria-hidden="true" />
              {t.addContact}
            </Button>
          </fieldset>

          <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">{t.paymentSettings} *</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="h-bank-name" className="text-xs text-muted-foreground">
                  {t.bankName}
                </Label>
                <Input id="h-bank-name" value={bank.bankName} onChange={(e) => setBank({ bankName: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="h-bank-holder" className="text-xs text-muted-foreground">
                  {t.accountHolder}
                </Label>
                <Input id="h-bank-holder" value={bank.holder} onChange={(e) => setBank({ holder: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1 sm:col-span-2 sm:grid sm:grid-cols-[1fr_auto] sm:gap-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="h-bank-iban" className="text-xs text-muted-foreground">
                    {t.iban}
                  </Label>
                  <Input
                    id="h-bank-iban"
                    value={bank.iban}
                    placeholder={ex('ES00 0000 0000 0000 0000 0000')}
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono uppercase"
                    aria-invalid={ibanOk === false || undefined}
                    aria-describedby="h-bank-iban-status"
                    onChange={(e) => setBank({ iban: e.target.value })}
                  />
                  {ibanOk != null && (
                    <p
                      id="h-bank-iban-status"
                      aria-live="polite"
                      className={cn(
                        'flex items-start gap-1 text-[11px]',
                        ibanOk ? 'text-success' : 'font-medium text-destructive',
                      )}
                    >
                      {ibanOk ? (
                        <CheckCircle2 className="mt-px size-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden="true" />
                      )}
                      {ibanOk ? t.ibanOk : t.ibanInvalid}
                    </p>
                  )}
                </div>
                <div className="flex flex-col gap-1 sm:w-40">
                  <Label htmlFor="h-bank-bic" className="text-xs text-muted-foreground">
                    {t.bic}
                  </Label>
                  <Input
                    id="h-bank-bic"
                    value={bank.bic}
                    placeholder={ex('CAIXESBBXXX')}
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono uppercase"
                    onChange={(e) => setBank({ bic: e.target.value })}
                  />
                </div>
              </div>
            </div>
            {bankIsChanging && (
              <div role="alert" className="flex flex-col gap-2 rounded-md border-2 border-destructive bg-destructive/10 px-3 py-2.5">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-destructive">
                  <ShieldAlert className="size-4" aria-hidden="true" />
                  {t.bankChangeTitle}
                </p>
                <p className="font-mono text-[11px] text-muted-foreground break-all">
                  {savedBank?.holder} · {savedBank?.iban} → <span className="font-semibold text-foreground">{bank.holder} · {bank.iban}</span>
                </p>
                <p className="text-xs text-destructive text-pretty">{t.bankChangeWarn}</p>
                <Label className="flex items-center gap-2 text-xs font-semibold">
                  <Checkbox checked={phoneVerified} onCheckedChange={(on) => setPhoneVerified(Boolean(on))} />
                  <Phone className="size-3.5" aria-hidden="true" />
                  {t.bankPhoneVerified}
                </Label>
                <Label htmlFor="h-bank-note" className="sr-only">
                  {t.bankChangeNote}
                </Label>
                <Input
                  id="h-bank-note"
                  value={bankNote}
                  placeholder={t.bankChangeNote}
                  onChange={(e) => setBankNote(e.target.value)}
                  className="h-8 bg-card text-xs"
                />
              </div>
            )}
            {(hotel?.bankHistory?.length ?? 0) > 0 && (
              <details className="text-[11px] text-muted-foreground">
                <summary className="flex cursor-pointer items-center gap-1 font-medium">
                  <History className="size-3.5" aria-hidden="true" />
                  {t.bankHistory} ({hotel!.bankHistory!.length})
                </summary>
                <ol className="mt-1 flex flex-col gap-1 pl-4">
                  {[...hotel!.bankHistory!].reverse().map((h, i) => (
                    <li key={i}>
                      <span className="font-mono">{stamp(h.at, lang)}</span> · {h.byName} ·{' '}
                      {h.before ? (
                        <span className="font-mono">
                          {h.before.iban} → {h.after?.iban}
                        </span>
                      ) : (
                        <>
                          {t.bankHistoryFirst} <span className="font-mono">{h.after?.iban}</span>
                        </>
                      )}
                      {h.phoneVerified && <span className="font-medium text-success"> · {t.bankHistoryPhone}</span>}
                      {h.note && ` · ${h.note}`}
                    </li>
                  ))}
                </ol>
              </details>
            )}
            <div className="flex flex-col gap-1">
              <Label htmlFor="h-pay-days" className="text-xs">
                {t.paymentDaysBefore}
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="h-pay-days"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={120}
                  value={form.paymentDaysBefore ?? ''}
                  onChange={(e) => set('paymentDaysBefore', e.target.value === '' ? undefined : Number(e.target.value))}
                  className="w-24 font-mono"
                  aria-describedby="h-pay-days-hint"
                />
                <span className="text-xs text-muted-foreground">{t.daysBeforeCheckIn}</span>
              </div>
              <p id="h-pay-days-hint" className="text-[11px] text-muted-foreground">
                {t.paymentDaysHint}
              </p>
            </div>
          </fieldset>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="h-notes">{t.priceNotes}</Label>
            <Textarea id="h-notes" rows={4} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </div>
          {hotel && <HotelComments hotel={hotel} />}
          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={onClose}>
              {t.cancel}
            </Button>
            <Button type="submit">{t.save}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
