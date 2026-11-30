/* apps/web/src/app/admin/backups/data.js — thin pass-through over api/backups */
export {
  getBackups,
  getBackupStats,
  getBackupCoverage,
  getBackupRetention,
  createBackup,
  deleteBackup,
  getBackupSchedules,
  createBackupSchedule,
  updateBackupSchedule,
  deleteBackupSchedule,
  runBackupSchedule,
  getRestoreJobs,
  createRestore,
  testRestoreBackup,
  getDrDrills,
  runDrDrill,
  getBackupTenants,
  exportTenant,
  detectStaleBackups,
  getBackupSettings,
  updateBackupSettings,
} from '../../../api/backups';

/* Table inventory for the subset picker (added 2026-11-30). */
import { getAccessToken } from '../../../stores/authStores';

export const getBackupTables = async () => {
  const base = import.meta.env.VITE_API_URL ?? 'http://localhost:3001';
  const res = await fetch(`${base}/admin/backups/tables`, {
    headers: { Authorization: `Bearer ${getAccessToken()}` },
  });
  if (!res.ok) throw new Error('could not load tables (' + res.status + ')');
  return res.json();
};
