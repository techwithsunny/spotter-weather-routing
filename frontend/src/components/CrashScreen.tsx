import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import { Component, type ReactNode } from 'react'

/** Shown instead of a blank page when drawing the app fails. */
export class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <Box role="alert" sx={{ maxWidth: 440, mx: 'auto', mt: '20vh', p: 3 }}>
        <Typography variant="h5" component="h1" gutterBottom>
          Something went wrong
        </Typography>
        <Typography sx={{ mb: 2 }}>
          Reload to try again. If it keeps happening, start with a new trip.
        </Typography>
        <Button variant="contained" onClick={() => window.location.reload()}>
          Reload
        </Button>
        <Button href="/" sx={{ ml: 1 }}>
          New trip
        </Button>
      </Box>
    )
  }
}
