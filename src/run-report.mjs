// What every search prints about pages it could not read, and when a run says nothing at all.

const hostOf = (e) => {
  try {
    return new URL(e.url).hostname;
  } catch {
    return e.source ?? e.url ?? 'Quelle';
  }
};

// A closed service fails on every page with the same words: from three on, one line tells it.
export function errorLines(errors, { shown = Infinity, bullet = '- ' } = {}) {
  const groups = new Map();
  for (const e of errors) {
    groups.set(e.error, [...(groups.get(e.error) ?? []), e]);
  }
  const lines = [...groups.values()].flatMap((group) =>
    group.length < 3
      ? group.map(
          (e) =>
            `${bullet}${e.url ? `${e.url}: ` : e.source && !e.error.startsWith(e.source) ? `${e.source}: ` : ''}${e.error}`,
        )
      : [
          `${bullet}${group.length} Seiten (${[...new Set(group.map(hostOf))].join(', ')}): ${group[0].error}`,
        ],
  );
  return lines.length > shown
    ? [...lines.slice(0, shown), `${bullet}… und ${lines.length - shown} weitere Meldungen`]
    : lines;
}

// Nothing read and errors: the run failed. The caller keeps the results of the last good run.
export function failedRun(read, errors) {
  if (read || !errors.length) return false;
  console.log(
    ['', ...errorLines(errors, { shown: 10 }), ''].join('\n') +
      '\nNichts gelesen: Der Lauf ist fehlgeschlagen und sagt nichts aus. Frühere Ergebnisse bleiben stehen.',
  );
  process.exitCode = 1;
  return true;
}
