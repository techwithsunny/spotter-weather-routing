import Box from '@mui/material/Box'
import type { RouteOption } from '../api'
import { RISK } from '../risk'

/** The route from start to end, colored by the risk on each stretch of road. */
export function RiskStrip({ route, longest }: { route: RouteOption; longest: number }) {
  const width = (route.distance_mi / longest) * 100
  return (
    <Box
      component="svg"
      viewBox={`0 0 ${route.distance_mi} 10`}
      preserveAspectRatio="none"
      aria-hidden="true"
      sx={{ display: 'block', width: `${width}%`, height: 10, borderRadius: '3px' }}
    >
      {route.checkpoints.map((point) => (
        <rect
          key={point.mile}
          x={point.from_mi}
          width={point.to_mi - point.from_mi}
          height="10"
          fill={RISK[point.risk].color}
          shapeRendering="crispEdges"
        />
      ))}
    </Box>
  )
}
