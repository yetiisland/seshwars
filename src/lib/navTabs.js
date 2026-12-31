import { MapPinIcon, BookmarkIcon, HomeIcon } from '../components/Icons'

const NAV_TABS = [
  { id: 'home', label: 'Home', Icon: HomeIcon },
  { id: 'spots', label: 'Spots', Icon: MapPinIcon },
  { id: 'saved', label: 'Saved', Icon: BookmarkIcon },
  { id: 'profile', label: 'Profile', Icon: null },
]

export function getNavTabs() {
  return NAV_TABS
}
