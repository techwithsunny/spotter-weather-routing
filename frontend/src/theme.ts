import { createTheme } from '@mui/material/styles'

/**
 * Barlow is drawn from California's highway signs and license plates, which suits a tool that lives
 * next to road signs. The petrol primary keeps clear of every risk color.
 */
export const theme = createTheme({
  palette: {
    primary: { main: '#0b5566', dark: '#053f4c', light: '#d9e8eb', contrastText: '#ffffff' },
    background: { default: '#f2f5f5', paper: '#ffffff' },
    text: { primary: '#10272d', secondary: '#4c6269' },
    divider: '#d5dfe1',
    error: { main: '#b3242e' },
  },
  shape: { borderRadius: 8 },
  typography: {
    fontFamily: "'Barlow', system-ui, sans-serif",
    fontSize: 15,
    h1: { fontSize: '1.25rem', fontWeight: 600, lineHeight: 1.2 },
    h2: { fontSize: '1.0625rem', fontWeight: 600, lineHeight: 1.3 },
    h3: { fontSize: '1rem', fontWeight: 600, lineHeight: 1.3 },
    body1: { fontSize: '1rem', lineHeight: 1.45 },
    body2: { fontSize: '0.9375rem', lineHeight: 1.45 },
    caption: { fontSize: '0.8125rem', lineHeight: 1.4 },
    button: { textTransform: 'none', fontWeight: 600, fontSize: '1rem' },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        // The map fills the window, and panels scroll inside it.
        'html, body': { height: '100%', overflow: 'hidden', overscrollBehavior: 'none' },
        body: { fontVariantNumeric: 'tabular-nums' },
        '::selection': { background: '#0b5566', color: '#ffffff' },
      },
    },
    MuiButtonBase: {
      defaultProps: { disableRipple: true },
      styleOverrides: {
        // Everything that can be pressed gives a little, the moment it's touched.
        root: {
          transition: 'transform 120ms ease-out, background-color 150ms, box-shadow 150ms',
          '&:active': { transform: 'scale(0.97)' },
          '@media (prefers-reduced-motion: reduce)': { '&:active': { transform: 'none' } },
          '&:focus-visible': { outline: '3px solid #0b5566', outlineOffset: 2 },
        },
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: { root: { whiteSpace: 'nowrap' } },
    },
    MuiTooltip: { styleOverrides: { tooltip: { fontSize: '0.8125rem' } } },
    MuiTableCell: { styleOverrides: { root: { padding: '8px 8px', fontSize: '0.875rem' } } },
  },
})
