import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Typography from '@mui/material/Typography'
import ButtonBase from '@mui/material/ButtonBase'
import { useEffect, useRef } from 'react'
import type { RouteOption } from '../api'
import { clock, weekday, zoneName } from '../format'
import { RiskBadge } from './RiskBadge'

interface Props {
  route: RouteOption
  checkpoint: number | null
  /** Scrolls inside its own box. Otherwise it scrolls with whatever holds it. */
  boxed: boolean
  onSelect: (index: number) => void
}

export function CheckpointTable({ route, checkpoint, boxed, onSelect }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const active = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    const row = active.current
    if (!box.current || !row) return
    // Scroll only the table. scrollIntoView would also pull a phone's page away from the map.
    const { offsetHeight: height, scrollTop } = box.current
    if (row.offsetTop < scrollTop + 40 || row.offsetTop + 40 > scrollTop + height) {
      box.current.scrollTop = row.offsetTop - height / 2
    }
  }, [checkpoint])

  return (
    <TableContainer
      ref={box}
      sx={{
        position: 'relative',
        ...(boxed
          ? {
              maxHeight: 'max(280px, 44dvh)',
              border: 1,
              borderColor: 'divider',
              borderRadius: 1.25,
            }
          : { overflow: 'visible', '& .MuiTableCell-root': { px: 0.625 } }),
      }}
    >
      <Table stickyHeader size="small" aria-label={`Checkpoints on route ${route.id}`}>
        <TableHead>
          <TableRow>
            <TableCell>Mile</TableCell>
            <TableCell>Arrive</TableCell>
            <TableCell align="right">Wind mph</TableCell>
            <TableCell align="right">Rain in/hr</TableCell>
            <TableCell align="right">Snow in/hr</TableCell>
            <TableCell>Risk</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {route.checkpoints.map((point, index) => (
            <TableRow
              key={point.mile}
              ref={index === checkpoint ? active : undefined}
              hover
              selected={index === checkpoint}
              onClick={() => onSelect(index)}
              sx={{ cursor: 'pointer' }}
            >
              <TableCell>
                <ButtonBase
                  aria-label={`Show mile ${Math.round(point.mile)} on the map`}
                  sx={{ font: 'inherit', fontWeight: 600, borderRadius: 0.5 }}
                >
                  {Math.round(point.mile)}
                </ButtonBase>
              </TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                {clock(point.eta, point.timezone)}
                <Typography variant="caption" component="div" color="text.secondary">
                  {weekday(point.eta, point.timezone)} {zoneName(point.timezone, point.eta)}
                </Typography>
              </TableCell>
              <TableCell align="right">{point.wind_mph ?? '?'}</TableCell>
              <TableCell align="right">{point.rain_in_hr ?? '?'}</TableCell>
              <TableCell align="right">{point.snow_in_hr ?? '?'}</TableCell>
              <TableCell>
                <RiskBadge risk={point.risk} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  )
}
