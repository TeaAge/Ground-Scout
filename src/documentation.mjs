import { readFileSync } from 'node:fs';

const readText = (path) => readFileSync(new URL('../docs/' + path, import.meta.url), 'utf8');
const readJSON = (path) => JSON.parse(readText(path));

export const INNOVATION_GUIDE = readText('archiv/verbesserungen-v5.md');
export const DISCOVERY_RESEARCH = readText('neue-suchansaetze.md');
export const WORKFLOW_GUIDE = readText('langsuche.md');
export const AUDIT_V6 = readText('archiv/ausfuehrung-v6.md');
export const AUDIT_V7 = readText('archiv/pruefung-v7.md');
export const LLM_GUIDE = readText('llm-recherche.md');
export const CRAWL_REPORT = readText('quellenausbau.md');
export const REVIEW_MARKDOWN = readText('archiv/kritische-bewertung.md');
export const LLM_PACKET_SCHEMA = readJSON('llm-listing-schema.json');
export const EXPLOITATION_GUIDE = readText('grundstueck-verwertung.md');
export const EXPLOITATION_SOURCES = readJSON('verwertungs-quellen.json');
