import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { evaluationBindingHash, matchingTranslation } from './evaluation-translation.ts';

const ALLOWED_SOURCE_DIRS = new Set(['v33-codex-tight', 'v33-agy-rescore-20261128', 'v33-claude-sonnet']);

/** A reviewed batch is published explicitly; later trial files stay private. */
export function readScoreReleases(root: string): Map<string, any> {
  const directory = path.join(root, 'data/score-releases');
  const selected = new Map<string, any>();
  const catalogKeys = new Set<string>();
  if (!fs.existsSync(directory)) return selected;
  const sha256 = (raw: Buffer) => createHash('sha256').update(raw).digest('hex');
  for (const file of fs.readdirSync(directory).filter((name) => name.endsWith('.json')).sort()) {
    const release = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
    if (release.version !== 1 || release.status !== 'approved' || !ALLOWED_SOURCE_DIRS.has(release.source_dir)
      || !Array.isArray(release.entries) || release.count !== release.entries.length) {
      throw new Error(`Invalid approved score release: ${file}`);
    }
    for (const entry of release.entries) {
      const id = entry.id;
      const catalogId = entry.catalog_id ?? id;
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id) || selected.has(id)
        || !['zh', 'en'].includes(entry.target_language)
        || typeof catalogId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(catalogId) || catalogKeys.has(catalogId)
        || !(catalogId === id || (/^z(?:yt-|en-)/.test(id) && catalogId === id.slice(1))
          || (/^zt\d+$/.test(id) && catalogId === id.slice(2)))) {
        throw new Error(`Invalid release entry: ${file}/${id}`);
      }
      const raw = fs.readFileSync(path.join(root, 'trial/results-local', release.source_dir, `${id}.json`));
      const translation = fs.readFileSync(path.join(root, `data/i18n/eval-${entry.target_language}`, `${id}.json`));
      if (sha256(raw) !== entry.score_sha256 || sha256(translation) !== entry.translation_sha256) {
        throw new Error(`Reviewed score or translation changed: ${id}`);
      }
      const score = JSON.parse(raw.toString('utf8'));
      const translated = JSON.parse(translation.toString('utf8'));
      const language = score.meta?.output_language;
      if (score.id !== id || !Number.isFinite(score.total) || score.total < 0 || score.total > 10
        || !score.evaluation || score.meta?.lyrics_hash !== entry.lyrics_hash
        || translated.source_dir !== release.source_dir || translated.target_language !== entry.target_language
        || !['en', 'zh'].includes(language) || translated.source_language !== language
        || entry.target_language !== (language === 'en' ? 'zh' : 'en')
        || typeof entry.source_binding_hash !== 'string' || !/^[a-f0-9]{64}$/.test(entry.source_binding_hash)
        || translated.source_binding_hash !== entry.source_binding_hash
        || evaluationBindingHash(id, release.source_dir, language, score.evaluation) !== entry.source_binding_hash
        || !matchingTranslation(translated, score.evaluation)) {
        throw new Error(`Reviewed score binding differs: ${id}`);
      }
      catalogKeys.add(catalogId);
      selected.set(id, { ...score, v33: true, releaseCatalogId: catalogId });
    }
  }
  return selected;
}
