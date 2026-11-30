/* TablePicker.jsx - multi-select of real database tables for subset backups.
 * Options come from GET /admin/backups/tables; multiple selections allowed. */
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { getBackupTables } from './data.js';

export default function TablePicker({ selected, onChange }) {
  const [tables, setTables] = useState([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState(null);
  useEffect(() => {
    let live = true;
    getBackupTables()
      .then((r) => live && setTables(Array.isArray(r) ? r : (r?.data ?? [])))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, []);
  const toggle = (t) =>
    onChange(selected.includes(t) ? selected.filter((x) => x !== t) : [...selected, t]);
  const shown = tables.filter((t) => !filter || t.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div className="bk-field">
      <label>
        Tables ({selected.length} selected)
        {error ? ` — could not load: ${error}` : ''}
      </label>
      <div style={{ position: 'relative', marginBottom: 6 }}>
        <Search size={13} style={{ position: 'absolute', left: 8, top: 8, opacity: 0.5 }} />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter tables…"
          style={{ paddingLeft: 26, width: '100%' }}
        />
      </div>
      <div
        style={{
          maxHeight: 180,
          overflowY: 'auto',
          border: '1px solid var(--border,#e2e8f0)',
          borderRadius: 8,
          padding: 6,
        }}
      >
        {shown.map((t) => (
          <label
            key={t}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 13,
              padding: '3px 4px',
            }}
          >
            <input type="checkbox" checked={selected.includes(t)} onChange={() => toggle(t)} />
            {t}
          </label>
        ))}
        {shown.length === 0 && (
          <div style={{ fontSize: 12, opacity: 0.6, padding: 6 }}>No tables match.</div>
        )}
      </div>
    </div>
  );
}
