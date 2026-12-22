import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Typography from '@mui/material/Typography'
import { makeDraft, PRESETS } from '../presets'
import type { Draft } from './TripForm'

export function Examples({ onPick }: { onPick: (choice: Draft) => void }) {
  return (
    <Box component="section" aria-labelledby="examples">
      <Typography id="examples" variant="h2" sx={{ mb: 1 }}>
        Or try an example
      </Typography>
      <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
        {PRESETS.map((preset, i) => (
          <ButtonBase
            key={preset.name}
            onClick={() => onPick(makeDraft(preset.trip))}
            sx={{
              display: 'block',
              width: '100%',
              textAlign: 'left',
              px: 1.5,
              py: 1.25,
              borderTop: i ? 1 : 0,
              borderColor: 'divider',
              '&:hover, &:focus-visible': { bgcolor: '#f0f6f7' },
            }}
          >
            <Typography component="span" sx={{ display: 'block', fontWeight: 600 }}>
              {preset.name}
            </Typography>
            <Typography component="span" variant="body2" color="text.secondary">
              {preset.detail}
            </Typography>
          </ButtonBase>
        ))}
      </Box>
    </Box>
  )
}
