import { createRoot } from 'react-dom/client';
import { AuthGate } from './components/AuthGate';
import { Dashboard } from './dashboard/Dashboard';
import './index.css';

// The old screens kept unverified leads in this browser. They are not PAL
// data, so remove them for good: the dashboard reads only PAL's database.
for (const key of ['pal_agency_leads_v1', 'reward_memory', 'pal_approved_backup_cursor_v1']) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* storage unavailable: nothing to remove */
  }
}

createRoot(document.getElementById('root')!).render(
  <AuthGate>
    <Dashboard />
  </AuthGate>
);
