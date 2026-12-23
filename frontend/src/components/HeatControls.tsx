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

/** Which weather the map shows, with its color key in one row. */
export function HeatControls({ layer, scales, status, loading, onRetry, onChange }: Props) {
  const unit = LAYERS.find((item) => item.value === layer)?.unit
  const edges = layer && layer !== 'risk' ? scales?.[layer] : undefined
  return (
    <Box
      sx={{
        p: 0.5,
        borderRadius: 1.75,
        bgcolor: 'background.paper',
        boxShadow: '0 3px 14px rgb(5 63 76 / 0.18)',
      }}
    >
      <ToggleButtonGroup
        exclusive
        fullWidth
        size="small"
        color="primary"
        value={layer}
        aria-label="Weather on the map"
        onChange={(_, next) => onChange(next)}
        sx={{ gap: 0.5 }}
      >
        {LAYERS.map((item) => (
          <ToggleButton
            key={item.value}
            value={item.value}
            sx={{
              height: 36,
              border: 0,
              '&&': { borderRadius: 1.25, m: 0 },
              textTransform: 'none',
              fontSize: '0.9375rem',
              fontWeight: 600,
              color: 'text.secondary',
              '&&.Mui-selected, &&.Mui-selected:hover': {
                bgcolor: 'primary.main',
                color: '#ffffff',
              },
            }}
          >
            {item.label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {status ? (
        <Box
          role="status"
          sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 28, px: 0.75 }}
        >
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
            aria-label={unit ? `Color key, ${unit}` : 'Color key'}
            sx={{
              display: 'grid',
              gridTemplateColumns: 'repeat(5, 1fr)',
              gap: '2px',
              m: 0,
              mt: 0.5,
              p: 0,
            }}
          >
            {TIERS.map((tier, i) => (
              <Typography
                key={tier}
                component="li"
                variant="caption"
                sx={{
                  listStyle: 'none',
                  textAlign: 'center',
                  whiteSpace: 'nowrap',
                  fontSize: '0.75rem',
                  lineHeight: 1.3,
                }}
              >
                <Box
                  component="span"
                  sx={{
                    display: 'block',
                    height: 5,
                    mb: '2px',
                    borderRadius: '2px',
                    bgcolor: RISK[tier].color,
                  }}
                />
                {edges ? range(i, edges, layer === 'wind') : RISK[tier].label}
                {i === 0 && unit && ` ${unit}`}
              </Typography>
            ))}
          </Box>
        )
      )}
    </Box>
  )
}
