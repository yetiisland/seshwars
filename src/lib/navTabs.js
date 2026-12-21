import { MapPinIcon, BookmarkIcon, HomeIcon, CalendarIcon } from '../components/Icons'
import { isPreviewOn } from './featureFlags'

const NAV_TABS_BASE = [
  { id: 'spots', label: 'Spots', Icon: MapPinIcon },
  { id: 'saved', label: 'Saved', Icon: BookmarkIcon },
  { id: 'profile', label: 'Profile', Icon: null },
]

const NAV_TABS_PREVIEW = [
  { id: 'spots', label: 'Spots', Icon: MapPinIcon },
  { id: 'saved', label: 'Saved', Icon: BookmarkIcon },
  { id: 'home', label: 'Home', Icon: HomeIcon },
  { id: 'events', label: 'Events', Icon: CalendarIcon },
  { id: 'profile', label: 'Profile', Icon: null },
]

// Single source of truth for the app's tab bar, shared by the mobile
// TabBar and the desktop nav so their labels can't drift apart.
export const NAV_TABS = NAV_TABS_BASE

export function getNavTabs() {
  return isPreviewOn() ? NAV_TABS_PREVIEW : NAV_TABS_BASE
}
