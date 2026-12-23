import ArrowBack from '@mui/icons-material/ArrowBack'
import Check from '@mui/icons-material/Check'
import Edit from '@mui/icons-material/Edit'
import Link from '@mui/icons-material/Link'
import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import IconButton from '@mui/material/IconButton'
import Typography from '@mui/material/Typography'
import type { Trip } from '../api'
import { dayTime, wholeNumber } from '../format'

interface Props {
  trip: Trip
  /** When it starts, as a moment. */
  start: number
  zone: string
  copied: boolean
  onNew: () => void
  onEdit: () => void
  onCopy: () => void
}

/** "Cheyenne", without the state. */
const city = (label: string) => label.split(',')[0]

/** The phone's top bar: which trip this is, and the way back. */
export function TripBar({ trip, start, zone, copied, onNew, onEdit, onCopy }: Props) {
  return (
    <Box
      sx={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        height: 50,
        px: 0.5,
      }}
    >
      <IconButton aria-label="New trip" onClick={onNew} sx={{ width: 44, height: 44 }}>
        <ArrowBack />
      </IconButton>
      <ButtonBase
        aria-label="Edit trip"
        aria-describedby="trip-name trip-facts"
        onClick={onEdit}
        sx={{
          flex: 1,
          minWidth: 0,
          height: 44,
          gap: 1,
          px: 0.5,
          borderRadius: 1,
          textAlign: 'left',
        }}
      >
        <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            id="trip-name"
            component="span"
            noWrap
            sx={{ display: 'block', fontWeight: 600, lineHeight: 1.2 }}
          >
            {city(trip.origin.label)} to {city(trip.destination.label)}
          </Typography>
          <Typography
            id="trip-facts"
            component="span"
            variant="caption"
            color="text.secondary"
            noWrap
            sx={{ display: 'block', lineHeight: 1.3 }}
          >
            {dayTime(start, zone)}, {wholeNumber(trip.loadLb)} lb
          </Typography>
        </Box>
        <Edit fontSize="small" sx={{ color: 'text.secondary' }} />
      </ButtonBase>
      <IconButton aria-label="Copy link" onClick={onCopy} sx={{ width: 44, height: 44 }}>
        {copied ? <Check color="primary" /> : <Link />}
      </IconButton>
      <Box
        component="span"
        role="status"
        sx={{
          position: 'absolute',
          width: 1,
          height: 1,
          overflow: 'hidden',
          clipPath: 'inset(50%)',
        }}
      >
        {copied && 'Link copied'}
      </Box>
    </Box>
  )
}
