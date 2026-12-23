import Autocomplete from '@mui/material/Autocomplete'
import TextField from '@mui/material/TextField'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { BUSY, canWait, fetchPlaces, type Place, retryDelay } from '../api'

interface Props {
  label: string
  value: Place | null
  error?: string
  onChange: (place: Place | null) => void
}

export function PlaceField({ label, value, error, onChange }: Props) {
  const [text, setText] = useState(value?.label ?? '')
  const [shown, setShown] = useState(value)
  // A place set from outside (swap) replaces the text. Clearing it while typing doesn't.
  if (value !== shown) {
    setShown(value)
    if (value) setText(value.label)
  }
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250)
    return () => clearTimeout(timer)
  }, [text])

  const wanted = text.trim()
  const searching = wanted.length >= 3 && wanted !== value?.label
  const settled = query === wanted // suggestions for earlier text must not be pickable
  const search = useQuery({
    queryKey: ['places', query],
    queryFn: ({ signal }) => fetchPlaces(query, signal),
    enabled: searching && settled,
    // "Nothing found" can come from a search that is limping, so it's worth asking again.
    staleTime: ({ state }) => (state.data?.length ? Infinity : 30_000),
    retry: canWait,
    retryDelay,
  })

  return (
    <Autocomplete
      value={value}
      inputValue={text}
      options={searching && settled ? (search.data ?? []) : []}
      autoHighlight
      clearOnBlur={false}
      getOptionLabel={(place) => place.label}
      isOptionEqualToValue={(a, b) => a.lat === b.lat && a.lon === b.lon}
      filterOptions={(found) => found}
      loading={searching && (!settled || search.isFetching)}
      loadingText={settled && search.failureCount ? BUSY : 'Searching'}
      noOptionsText={
        search.error
          ? search.error.message
          : value
            ? 'Type to search for another place'
            : wanted.length < 3
              ? 'Type at least 3 letters of a US city or address'
              : 'No US place matches that'
      }
      onInputChange={(_, next, reason) => {
        if (reason === 'reset') return
        setText(next)
        // Edited text no longer names the chosen place, so the form can't submit the old one.
        if (reason === 'input' && value) onChange(null)
      }}
      onChange={(_, place) => onChange(place)}
      renderInput={(params) => (
        <TextField {...params} label={label} error={Boolean(error)} helperText={error} />
      )}
    />
  )
}
