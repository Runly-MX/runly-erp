import { useEffect } from 'react'
import '../../../../../packages/pos-ui/src/erp.css'

// AirFlow identity while a POS operating screen is mounted. On <html> so dialogs and menus portaled to <body> follow it;
// removed on unmount, so the rest of the ERP keeps the Runly look. A counter lets nested users (shell + screen) overlap.
let users = 0
export function useAirflow() {
  useEffect(() => {
    users += 1
    document.documentElement.dataset.airflow = ''
    return () => { users -= 1; if (!users) delete document.documentElement.dataset.airflow }
  }, [])
}
