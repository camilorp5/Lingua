import { useRef, useState } from 'react';
import { downloadBackup, parseBackup, restoreBackup } from '../../utils/backup.js';

// Exportar / importar todos los datos locales del dispositivo en un archivo JSON.
export default function BackupCard() {
  const fileInputRef = useRef(null);
  const [message, setMessage] = useState(null);

  function handleExport() {
    try {
      const count = downloadBackup();
      setMessage({ type: 'ok', text: `Copia descargada (${count} bloques de datos). Guárdala en un lugar seguro.` });
    } catch {
      setMessage({ type: 'error', text: 'No se pudo crear la copia.' });
    }
  }

  async function handleFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const backup = parseBackup(await file.text());
      const date = backup.exportedAt ? new Date(backup.exportedAt).toLocaleString() : 'fecha desconocida';
      if (!window.confirm(
        `Se reemplazarán TODAS tus palabras, repasos y ajustes de este dispositivo por la copia del ${date}. ¿Continuar?`
      )) return;
      restoreBackup(backup);
      window.location.reload();
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'No se pudo importar la copia.' });
    }
  }

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept="application/json,.json"
      onChange={handleFile}
      className="hidden"
    />
  );

  const feedback = message && (
    <p role="status" className={`text-xs ${message.type === 'error' ? 'text-red-400' : 'text-emerald-400'}`}>
      {message.text}
    </p>
  );

  return (
    <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-bold text-white">Copia de seguridad</h2>
        <p className="text-xs text-slate-400 mt-1">
          Tus palabras, repasos y ajustes se guardan solo en este dispositivo. Exporta una copia para
          pasarlos a otro móvil, a la app instalada o para no perderlos.
        </p>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleExport}
          className="flex-1 rounded-xl border border-slate-700 py-2.5 text-sm font-bold text-slate-200 hover:border-amber-400 hover:text-amber-300"
        >
          ⬇️ Exportar
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="flex-1 rounded-xl border border-slate-700 py-2.5 text-sm font-bold text-slate-200 hover:border-amber-400 hover:text-amber-300"
        >
          ⬆️ Importar
        </button>
      </div>
      {fileInput}
      {feedback}
    </section>
  );
}
