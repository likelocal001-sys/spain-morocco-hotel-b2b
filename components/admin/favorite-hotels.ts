'use client'

import { useMemo } from 'react'
import { favoriteHotels } from '@/lib/favorite-hotels'
import { useApp } from '@/lib/store'
import { useInquiries } from './inquiries-tab'

/** The hotels marked ⭐ (most used in their city), for operations' hotel pickers. */
export function useFavoriteHotels() {
  const { hotels, reservations } = useApp()
  const { inquiries } = useInquiries()
  return useMemo(() => favoriteHotels(hotels, reservations, inquiries), [hotels, reservations, inquiries])
}
