import Box from '@mui/material/Box'
import type { Risk } from '../api'
import { RISK } from '../risk'

export function RiskBadge({ risk }: { risk: Risk }) {
  const { label, color, ink } = RISK[risk]
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-block',
        px: 1,
        py: 0.25,
        borderRadius: 1,
        bgcolor: color,
        color: ink,
        fontSize: '0.8125rem',
        fontWeight: 600,
        lineHeight: 1.4,
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </Box>
  )
}
