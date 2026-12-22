import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import type { Heatmap, LayerName } from '../api'
import { RISK, TIERS } from '../risk'

const LAYERS: { value: LayerName; label: string; unit?: string }[] = [
  { value: 'risk', label: 'Risk' },
  { value: 'wind', label: 'Wind', unit: 'mph' },
  { value: 'rain', label: 'Rain', unit: 'in/hr' },
  { value: 'snow', label: 'Snow', unit: 'in/hr' },
]

/** The brief starts no travel at 55 mph, but only above 1 in/hr of rain and 3 in/hr of snow. */
const range = (tier: number, edges: readonly number[], topIncluded: boolean) => {
  if (tier === 0) return `Under ${edges[0]}`
  return tier === edges.length && !topIncluded ? `Over ${edges[tier - 1]}` : `${edges[tier - 1]}+`
}

interface Props {
  layer: LayerName | null
  scales?: Heatmap['scales']
  status: string | null
  loading: boolean
  onRetry?: () => void
  onChange: (layer: LayerName | null) => void
}

export function HeatControls({ layer, scales, status, loading, onRetry, onChange }: Props) {
  const unit = LAYERS.find((item) => item.value === layer)?.unit
  const edges = layer && layer !== 'risk' ? scales?.[layer] : undefined
  return (
    <Box
      sx={{
        position: 'absolute',
        top: 12,
        left: 12,
        maxWidth: 'calc(100% - 76px)',
        p: 1,
        borderRadius: 1.25,
        bgcolor: 'background.paper',
        boxShadow: '0 3px 14px rgb(5 63 76 / 0.18)',
      }}
    >
      <ToggleButtonGroup
        exclusive
        size="small"
        color="primary"
        value={layer}
        aria-label="Weather on the map"
        onChange={(_, next) => onChange(next)}
      >
        {LAYERS.map((item) => (
          <ToggleButton
            key={item.value}
            value={item.value}
            sx={{ px: 1.5, textTransform: 'none', fontSize: '0.9375rem' }}
          >
            {item.label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {status ? (
        <Box role="status" sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1, px: 0.5 }}>
          {loading && <CircularProgress size={14} aria-hidden="true" />}
          <Typography variant="caption">{status}</Typography>
          {onRetry && (
            <Button size="small" onClick={onRetry}>
              Try again
            </Button>
          )}
        </Box>
      ) : (
        layer && (
          <Box
            component="ul"
            aria-label="Color key"
            sx={{ display: 'flex', flexWrap: 'wrap', gap: '2px 10px', m: 0, mt: 1, p: 0, px: 0.5 }}
          >
            {TIERS.map((tier, i) => (
              <Typography
                key={tier}
                component="li"
                variant="caption"
                sx={{ display: 'flex', alignItems: 'center', gap: 0.5, listStyle: 'none' }}
              >
                <Box
                  component="span"
                  sx={{ width: 12, height: 12, borderRadius: '2px', bgcolor: RISK[tier].color }}
                />
                {edges ? range(i, edges, layer === 'wind') : RISK[tier].label}
              </Typography>
            ))}
            {unit && (
              <Typography component="li" variant="caption" sx={{ listStyle: 'none' }}>
                {unit}
              </Typography>
            )}
          </Box>
        )
      )}
    </Box>
  )
}
