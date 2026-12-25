/**
 * Strict Schema, Semantic-Family Termbase & Anti-Drift Validator for Santa's Workshop.
 * Run: npx tsx scripts/check-i18n.ts
 *
 * Enforces across all 9 locales (en, zh-CN, ja, ko, ru, es, pt-BR, fr, de):
 *  1. 100% key parity with src/i18n/locales/en.json (no missing, extra, or empty keys)
 *  2. Exact {placeholder} variable parity on every key
 *  3. Verbatim model-name guard (Elf-GPT, Rudolph-70B, Kringle-MoE preserved everywhere)
 *  4. Inflection-aware semantic-family root stem verification (conceptStems)
 *  5. Per-language Cozy Mode banned-drift-term blocklist (catches synonym regressions)
 *  6. Native script presence for CJK & Russian on BOTH Cozy AND Real-ML explanatory prose
 *  7. Untranslated English leak check (with explicit technical allowlist + cognates)
 *  8. Static TypeScript source audit verifying every t('...') / tm(..., '...') key exists
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const I18N_DIR = path.join(ROOT, 'src', 'i18n');
const LOCALES_DIR = path.join(I18N_DIR, 'locales');

interface SchemaPolicy {
  locales: string[];
  allowSameAsEnglishKeys: string[];
  allowedCognates: Record<string, string[]>;
  skipScriptCheckKeys: string[];
  conceptKeyChecks: Record<string, string[]>;
}

interface LangTermbase {
  label: string;
  scriptRegex?: string;
  bannedCozyPatterns: string[];
  conceptStems: Record<string, string[]>;
}

interface TermbaseFile {
  verbatimModels: string[];
  languages: Record<string, LangTermbase>;
}

function flatten(obj: Record<string, any>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(out, flatten(v, p));
    } else {
      out[p] = String(v ?? '');
    }
  }
  return out;
}

function isTechKey(key: string): boolean {
  return (
    key.endsWith('Tech') ||
    key.includes('_techName') ||
    key.includes('_techDesc') ||
    key.includes('_techHint') ||
    key.startsWith('hwTech.') ||
    key.startsWith('hwDescTech.') ||
    key.startsWith('modelsTech.') ||
    key.startsWith('metricsTech.')
  );
}

const PLACEHOLDER_RE = /\{(\w+)\}/g;
function extractPlaceholders(s: string): string[] {
  const set = new Set<string>();
  let m: RegExpExecArray | null;
  PLACEHOLDER_RE.lastIndex = 0;
  while ((m = PLACEHOLDER_RE.exec(s)) !== null) set.add(m[1]);
  return Array.from(set).sort();
}

function main(): number {
  const errors: string[] = [];
  const schema: SchemaPolicy = JSON.parse(fs.readFileSync(path.join(I18N_DIR, 'schema.json'), 'utf8'));
  const termbase: TermbaseFile = JSON.parse(fs.readFileSync(path.join(I18N_DIR, 'termbase.json'), 'utf8'));
  const enFlat = flatten(JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'en.json'), 'utf8')));
  const enKeys = new Set(Object.keys(enFlat));

  const allowSame = new Set(schema.allowSameAsEnglishKeys);
  const skipScript = new Set(schema.skipScriptCheckKeys);

  let totalChecked = 0;

  for (const loc of schema.locales) {
    const file = path.join(LOCALES_DIR, `${loc}.json`);
    if (!fs.existsSync(file)) {
      errors.push(`[${loc}] Missing locale file: ${file}`);
      continue;
    }
    const flat = flatten(JSON.parse(fs.readFileSync(file, 'utf8')));
    const keys = new Set(Object.keys(flat));
    const tb = termbase.languages[loc];
    const cognates = new Set(schema.allowedCognates[loc] ?? []);
    const bannedRegexes = (tb?.bannedCozyPatterns ?? []).map((p) => new RegExp(p, 'iu'));
    const scriptRe = tb?.scriptRegex ? new RegExp(tb.scriptRegex, 'u') : null;

    // 1. Key parity
    for (const k of enKeys) {
      if (!keys.has(k)) errors.push(`[${loc}] Missing key: ${k}`);
    }
    for (const k of keys) {
      if (!enKeys.has(k)) errors.push(`[${loc}] Extra undeclared key: ${k}`);
    }

    // 2. Per-key checks
    for (const k of enKeys) {
      if (!keys.has(k)) continue;
      totalChecked++;
      const val = flat[k];
      const enVal = enFlat[k];

      if (typeof val !== 'string' || val.trim().length === 0) {
        errors.push(`[${loc}] Empty value at "${k}"`);
        continue;
      }

      // Placeholder parity
      const enPh = extractPlaceholders(enVal).join(',');
      const locPh = extractPlaceholders(val).join(',');
      if (enPh !== locPh) {
        errors.push(`[${loc}] Placeholder mismatch at "${k}": expected [${enPh}], got [${locPh}]`);
      }

      // Verbatim model guard: if English mentions Elf-GPT / Rudolph-70B / Kringle-MoE, target MUST keep it verbatim!
      for (const model of termbase.verbatimModels) {
        if (enVal.includes(model) && !val.includes(model)) {
          errors.push(`[${loc}] Verbatim model "${model}" missing or mutated at "${k}": ${JSON.stringify(val)}`);
        }
      }

      // Cozy Mode banned-drift blocklist (skips Real-ML tech keys!)
      if (!isTechKey(k)) {
        for (const rx of bannedRegexes) {
          if (rx.test(val)) {
            errors.push(`[${loc}] Banned drift term (${rx.source}) in Cozy key "${k}": ${JSON.stringify(val)}`);
          }
        }
      }

      if (loc === 'en') continue;

      // Untranslated equality check
      if (val === enVal && !allowSame.has(k) && !cognates.has(k)) {
        errors.push(`[${loc}] Untranslated (identical to EN) at "${k}": ${JSON.stringify(val)}`);
      }

      // Native script check for CJK & Russian (applies to BOTH Cozy and Real-ML prose!)
      if (scriptRe && !skipScript.has(k)) {
        const stripped = val.replace(/\{(\w+)\}/g, '');
        if (!scriptRe.test(stripped)) {
          errors.push(`[${loc}] Missing native script characters at "${k}": ${JSON.stringify(val)}`);
        }
      }
    }

    // 3. Semantic-family stem coherence check (inflection-aware!)
    if (tb?.conceptStems) {
      for (const [concept, keyList] of Object.entries(schema.conceptKeyChecks)) {
        const stems = tb.conceptStems[concept];
        if (!stems || stems.length === 0) continue;
        const stemRe = new RegExp(stems.join('|'), 'iu');
        for (const k of keyList) {
          const val = flat[k];
          if (val && !stemRe.test(val)) {
            errors.push(
              `[${loc}] Semantic family "${concept}" (${stems.join('/')}) missing at "${k}": ${JSON.stringify(val)}`,
            );
          }
        }
      }
    }
  }

  // 4. Static TypeScript audit: verify all static t('key') / tm(..., 'key') calls exist in en.json
  const walkTs = (dir: string): string[] => {
    const files: string[] = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name !== 'locales') files.push(...walkTs(full));
      } else if (ent.name.endsWith('.ts')) {
        files.push(full);
      }
    }
    return files;
  };

  const tsFiles = walkTs(path.join(ROOT, 'src'));
  const tCallRe = /\b(?:t|tr)\(\s*'([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)'/g;
  const tmCallRe = /\btm\(\s*[^,'"]+,\s*'([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)'\s*,\s*'([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)'/g;
  for (const tf of tsFiles) {
    const src = fs.readFileSync(tf, 'utf8');
    let m: RegExpExecArray | null;
    tCallRe.lastIndex = 0;
    while ((m = tCallRe.exec(src)) !== null) {
      if (!enKeys.has(m[1])) {
        errors.push(`[${path.relative(ROOT, tf)}] Unknown i18n key in t(): "${m[1]}"`);
      }
    }
    tmCallRe.lastIndex = 0;
    while ((m = tmCallRe.exec(src)) !== null) {
      if (!enKeys.has(m[1])) {
        errors.push(`[${path.relative(ROOT, tf)}] Unknown cozy key in tm(): "${m[1]}"`);
      }
      if (!enKeys.has(m[2])) {
        errors.push(`[${path.relative(ROOT, tf)}] Unknown tech key in tm(): "${m[2]}"`);
      }
    }
  }

  console.log(
    `i18n Audit: ${schema.locales.length} locales x ${enKeys.size} keys = ${totalChecked} strings validated.`,
  );
  const showAll = process.argv.includes('--all');
  const limit = showAll ? errors.length : 80;
  if (errors.length > 0) {
    console.error(`FAILED with ${errors.length} error(s):`);
    for (const e of errors.slice(0, limit)) console.error('  ERR:', e);
    if (errors.length > limit) console.error(`  ... and ${errors.length - limit} more (pass --all to view all).`);
    return 1;
  }
  console.log(
    'PASSED: 100% key/placeholder parity, verbatim model guard, semantic-family stems, Cozy drift blocklist, native-script check, and TS source audit.',
  );
  return 0;
}

process.exit(main());
