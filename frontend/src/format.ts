const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(timeZone: string, options: Intl.DateTimeFormatOptions) {
  const key = timeZone + JSON.stringify(options)
  let found = formatters.get(key)
  if (!found) {
    found = new Intl.DateTimeFormat('en-US', { timeZone, ...options })
    formatters.set(key, found)
  }
  return found
}

type Moment = string | number | Date

/** "Wed, Dec 23, 8:00 AM MST" */
export const dateTime = (when: Moment, timeZone: string) =>
  formatter(timeZone, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(when))

/** "Wed 8:00 AM MST" */
export const dayTime = (when: Moment, timeZone: string) =>
  formatter(timeZone, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(when))

/** "Wed 8:15 AM" */
export const dayClock = (when: Moment, timeZone: string) =>
  formatter(timeZone, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(
    new Date(when),
  )

/** "12:36 PM" */
export const clock = (when: Moment, timeZone: string) =>
  formatter(timeZone, { hour: 'numeric', minute: '2-digit' }).format(new Date(when))

/** "Tue" */
export const weekday = (when: Moment, timeZone: string) =>
  formatter(timeZone, { weekday: 'short' }).format(new Date(when))

export const zoneName = (timeZone: string, when: Moment = Date.now()) =>
  formatter(timeZone, { timeZoneName: 'short' })
    .formatToParts(new Date(when))
    .find((part) => part.type === 'timeZoneName')!.value

export function duration(seconds: number) {
  const minutes = Math.round(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours} h ${String(minutes % 60).padStart(2, '0')} min` : `${minutes} min`
}

export const wholeNumber = (value: number) => Math.round(value).toLocaleString('en-US')

/** Wall-clock time in a zone as a datetime-local value, "2026-12-23T08:00". */
export function localInput(when: number, timeZone: string) {
  const parts = Object.fromEntries(
    formatter(timeZone, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(when))
      .map((part) => [part.type, part.value]),
  )
  // Typing 2026 passes through the year 2, which has to stay readable as a date.
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

/** The moment a datetime-local value names in a zone. NaN when the field is empty. */
export function fromLocalInput(value: string, timeZone: string) {
  const wall = Date.parse(`${value}Z`)
  if (Number.isNaN(wall)) return NaN
  const offsetAt = (when: number) => Date.parse(`${localInput(when, timeZone)}Z`) - when
  // Twice, because the first guess can land on the other side of a clock change.
  return wall - offsetAt(wall - offsetAt(wall))
}

/** Now, rounded up to the next quarter hour. */
export const nextQuarterHour = () => Math.ceil(Date.now() / 900_000) * 900_000
