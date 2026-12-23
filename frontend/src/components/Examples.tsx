import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Typography from '@mui/material/Typography'
import { makeDraft, PRESETS } from '../presets'
import type { Draft } from './TripForm'

interface Props {
  /** One row to swipe through, which leaves a phone room for the map. */
  strip: boolean
  onPick: (choice: Draft) => void
}

export function Examples({ strip, onPick }: Props) {
  return (
    <Box component="section" aria-labelledby="examples" sx={{ minWidth: 0 }}>
      <Typography
        id="examples"
        variant="body2"
        component="h2"
        color="text.secondary"
        sx={{ mb: 0.75 }}
      >
        Or try an example
      </Typography>
      <Box
        sx={
          strip
            ? {
                display: 'flex',
                gap: 1,
                mx: -2,
                px: 2,
                py: 0.5,
                overflowX: 'auto',
                scrollbarWidth: 'none',
              }
            : { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }
        }
      >
        {PRESETS.map((preset) => (
          <ButtonBase
            key={preset.name}
            onClick={() => onPick(makeDraft(preset.trip))}
            sx={{
              display: 'block',
              flexShrink: 0,
              px: strip ? 1.75 : 1.25,
              py: 1.25,
              textAlign: 'left',
              borderRadius: strip ? 6 : 1.25,
              bgcolor: strip ? 'primary.light' : 'background.default',
              '@media (hover: hover)': { '&:hover': { bgcolor: 'primary.light' } },
            }}
          >
            <Typography
              component="span"
              variant="body2"
              sx={{ display: 'block', fontWeight: 600, lineHeight: 1.25 }}
            >
              {preset.name}
            </Typography>
            {!strip && (
              <Typography
                component="span"
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.25, lineHeight: 1.3 }}
              >
                {preset.detail}
              </Typography>
            )}
          </ButtonBase>
        ))}
      </Box>
    </Box>
  )
}
