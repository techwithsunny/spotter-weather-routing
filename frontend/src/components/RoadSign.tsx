import Box from '@mui/material/Box'

/** A road number drawn as the sign a driver looks for: Interstate, US route or state route. */
export function RoadSign({ road }: { road: string }) {
  const [kind, number] = road.split('-')
  const interstate = kind === 'I'
  const us = kind === 'US'
  const width = number.length > 2 ? 34 : 28
  return (
    <Box
      component="svg"
      role="img"
      aria-label={interstate ? `Interstate ${number}` : us ? `US ${number}` : `${kind} ${number}`}
      viewBox={`0 0 ${width} 28`}
      sx={{ width, height: 28, flexShrink: 0, display: 'block' }}
    >
      {interstate ? (
        <>
          <path
            d={`M3 5c3 1 6 0 8-3l3 2h${width - 28}l3-2c2 3 5 4 8 3 3 8 1 18-${width / 2 - 3} 22C2 23 0 13 3 5Z`}
            fill="#1f4e9e"
            stroke="#ffffff"
            strokeWidth="1"
          />
          <path d={`M3 5c3 1 6 0 8-3l3 2h${width - 28}l3-2c2 3 5 4 8 3l.8 4H2.200Z`} fill="#b8232f" />
        </>
      ) : (
        <rect
          x="1"
          y="3"
          width={width - 2}
          height="22"
          rx={us ? 8 : 4}
          fill="#ffffff"
          stroke="#10272d"
          strokeWidth="2"
        />
      )}
      <text
        x={width / 2}
        y={interstate ? 20.5 : 19}
        textAnchor="middle"
        fontSize={number.length > 2 ? 12 : 13}
        fontWeight="700"
        fontFamily="'Barlow Semi Condensed', sans-serif"
        fill={interstate ? '#ffffff' : '#10272d'}
      >
        {number}
      </text>
    </Box>
  )
}
