import ExpandMore from '@mui/icons-material/ExpandMore'
import SwapVert from '@mui/icons-material/SwapVert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import ButtonBase from '@mui/material/ButtonBase'
import Collapse from '@mui/material/Collapse'
import FormControlLabel from '@mui/material/FormControlLabel'
import IconButton from '@mui/material/IconButton'
import InputAdornment from '@mui/material/InputAdornment'
import Switch from '@mui/material/Switch'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import { type FormEvent, useState } from 'react'
import type { Place, Trip } from '../api'
import { fromLocalInput, localInput, nextQuarterHour, zoneName } from '../format'
import { isTime } from '../tripUrl'
import { PlaceField } from './PlaceField'

const MAX_LOAD = 60_000
const MAX_DAYS_AHEAD = 10

export interface Draft extends Omit<Trip, 'origin' | 'destination' | 'loadLb'> {
  origin: Place | null
  destination: Place | null
  loadLb: string
}

/** Which error messages a change can put right. A new start also moves the departure's time zone. */
const SETTLES: Partial<Record<keyof Draft, string[]>> = {
  origin: ['origin', 'destination', 'depart'],
  destination: ['destination'],
  depart: ['depart'],
  loadLb: ['load_lb'],
}

const withCommas = (digits: string) => digits && Number(digits).toLocaleString('en-US')

interface Props {
  initial: Draft
  busy: boolean
  errors: Record<string, string>
  /** Something was entered. The map shows the places before anything is planned. */
  onChange: (draft: Draft) => void
  onSubmit: (trip: Trip) => void
}

export function TripForm({ initial, busy, errors, onChange, onSubmit }: Props) {
  const [draft, setDraft] = useState(initial)
  // Kept as typed until the field loses focus. Adding commas mid-edit once turned 42,000 into 45.
  const [weight, setWeight] = useState(withCommas(initial.loadLb))
  const [problem, setProblem] = useState(errors)
  const [answered, setAnswered] = useState(errors)
  if (errors !== answered) {
    setAnswered(errors)
    setProblem(errors)
  }
  const change = (changes: Partial<Draft>) => {
    const next = { ...draft, ...changes }
    // 10:15 in Denver has already passed in New York.
    const zone = changes.origin?.timezone
    if (zone && next.depart && next.depart < localInput(Date.now(), zone)) {
      next.depart = localInput(nextQuarterHour(), zone)
    }
    setDraft(next)
    onChange(next)
    const settled = Object.keys(changes).flatMap((key) => SETTLES[key as keyof Draft] ?? [])
    setProblem((current) =>
      Object.fromEntries(Object.entries(current).filter(([field]) => !settled.includes(field))),
    )
  }
  const [opened] = useState(Date.now)
  const [more, setMore] = useState(false)
  const zone = draft.origin?.timezone

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const { origin, destination } = draft
    const loadLb = Number(draft.loadLb)
    const found: Record<string, string> = {}
    if (!origin) found.origin = 'Pick a place from the list.'
    if (!destination) found.destination = 'Pick a place from the list.'
    if (!isTime(draft.depart)) found.depart = 'Enter a departure date and time.'
    if (!draft.loadLb.trim() || !(loadLb >= 0 && loadLb <= MAX_LOAD)) {
      found.load_lb = 'Enter a weight from 0 to 60,000 lb.'
    }
    setProblem(found)
    if (origin && destination && !Object.keys(found).length) {
      onSubmit({ ...draft, origin, destination, loadLb })
    }
  }

  return (
    <Box component="form" onSubmit={submit} noValidate sx={{ display: 'grid', gap: 1.5 }}>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) auto',
          gap: 0.5,
          alignItems: 'center',
        }}
      >
        <Box sx={{ display: 'grid', gap: 1.5 }}>
          <PlaceField
            label="From"
            value={draft.origin}
            error={problem.origin}
            onChange={(origin) => change({ origin })}
          />
          <PlaceField
            label="To"
            value={draft.destination}
            error={problem.destination}
            onChange={(destination) => change({ destination })}
          />
        </Box>
        <Tooltip title="Swap start and end">
          <span>
            <IconButton
              aria-label="Swap start and end"
              disabled={!draft.origin || !draft.destination}
              onClick={() => change({ origin: draft.destination, destination: draft.origin })}
            >
              <SwapVert />
            </IconButton>
          </span>
        </Tooltip>
      </Box>

      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1.65fr) minmax(0, 1fr)',
          gap: 1.5,
          alignItems: 'start',
          '@media (max-width: 359px)': { gridTemplateColumns: '1fr' },
        }}
      >
        <TextField
          type="datetime-local"
          label="Departure"
          value={draft.depart}
          onChange={(event) => change({ depart: event.target.value })}
          error={Boolean(problem.depart)}
          helperText={
            problem.depart ??
            (zone
              ? `Local time at the start (${zoneName(zone, fromLocalInput(draft.depart, zone) || opened)})`
              : 'Local time at the start')
          }
          slotProps={{
            inputLabel: { shrink: true },
            htmlInput: zone && {
              min: localInput(opened, zone),
              max: localInput(opened + MAX_DAYS_AHEAD * 86_400_000, zone),
            },
          }}
          sx={{ '& input': { pr: 1 } }}
        />
        <TextField
          label="Load weight"
          value={weight}
          onChange={(event) => {
            const typed = event.target.value.split('.')[0].replace(/[^\d,]/g, '')
            setWeight(typed)
            change({ loadLb: typed.replaceAll(',', '') })
          }}
          onBlur={() => setWeight(withCommas(draft.loadLb))}
          error={Boolean(problem.load_lb)}
          helperText={problem.load_lb}
          slotProps={{
            htmlInput: { inputMode: 'numeric' },
            input: { endAdornment: <InputAdornment position="end">lb</InputAdornment> },
          }}
        />
      </Box>

      <Box>
        <ButtonBase
          aria-expanded={more}
          aria-controls="more-options"
          onClick={() => setMore(!more)}
          sx={{ width: '100%', minHeight: 44, gap: 1, textAlign: 'left', borderRadius: 1 }}
        >
          <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="span" variant="body2" sx={{ display: 'block', fontWeight: 600 }}>
              More options
            </Typography>
            <Typography
              component="span"
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block' }}
            >
              Weather every {draft.intervalMi} mi, {draft.rest ? 'with rest' : 'no rest'},{' '}
              {draft.simulate ? 'simulated storm' : 'live forecast'}
            </Typography>
          </Box>
          <ExpandMore
            sx={{ transition: 'transform 200ms', transform: more ? 'rotate(180deg)' : 'none' }}
          />
        </ButtonBase>
        <Collapse in={more} id="more-options">
          <Box
            sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}
          >
            <Typography id="spacing" variant="body2">
              Check the weather every
            </Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              color="primary"
              value={draft.intervalMi}
              aria-labelledby="spacing"
              onChange={(_, intervalMi) => intervalMi && change({ intervalMi })}
            >
              {([10, 25, 50] as const).map((miles) => (
                <ToggleButton key={miles} value={miles} sx={{ px: 1.5, textTransform: 'none' }}>
                  {miles} mi
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>

          <Box sx={{ display: 'grid' }}>
            <FormControlLabel
              control={<Switch checked={draft.rest} onChange={(_, rest) => change({ rest })} />}
              label="Add required rest (10 h off after 11 h driving)"
              slotProps={{ typography: { variant: 'body2' } }}
            />
            <FormControlLabel
              control={
                <Switch checked={draft.simulate} onChange={(_, simulate) => change({ simulate })} />
              }
              label="Use a simulated storm instead of the forecast"
              slotProps={{ typography: { variant: 'body2' } }}
            />
          </Box>
        </Collapse>
      </Box>

      <Button type="submit" variant="contained" size="large" loading={busy} sx={{ minHeight: 48 }}>
        Compare routes
      </Button>
    </Box>
  )
}
