import { createHash } from 'node:crypto';

export interface FocusQuestions {
  q1_final_object: string;
  q2_role_of_I: string;
  q3_source_of_hope: string;
  q4_remove_god_test: string;
}

export interface EvalEn {
  title_en?: string;
  summary: string;
  biblical_reason: string;
  focus_reason: string;
  clarity_reason: string;
  focus_questions: FocusQuestions;
  hits: { code: string; why: string }[];
}

export type EvalTranslation = EvalEn & { src_hash?: string; codes?: string[] };

export function evaluationSourceHash(evaluation: EvalEn): string {
  const hits = evaluation.hits ?? [];
  // Match Python json.dumps(translate_eval_zh.source(evaluation), ensure_ascii=False, sort_keys=True).
  // The projection contains only text fields, four named questions, and an ordered array of reasons.
  const jsonObject = (entries: Record<string, string>) =>
    '{' + Object.keys(entries).sort().map((key) => JSON.stringify(key) + ': ' + entries[key]).join(', ') + '}';
  const jsonText = (value: string | undefined) => JSON.stringify(value === undefined ? '' : value);
  const questions = evaluation.focus_questions;
  const source = jsonObject({
    summary: jsonText(evaluation.summary),
    biblical_reason: jsonText(evaluation.biblical_reason),
    focus_reason: jsonText(evaluation.focus_reason),
    clarity_reason: jsonText(evaluation.clarity_reason),
    focus_questions: jsonObject({
      q1_final_object: jsonText(questions?.q1_final_object),
      q2_role_of_I: jsonText(questions?.q2_role_of_I),
      q3_source_of_hope: jsonText(questions?.q3_source_of_hope),
      q4_remove_god_test: jsonText(questions?.q4_remove_god_test),
    }),
    hits: '[' + hits.map((hit) => jsonText(hit.why)).join(', ') + ']',
  });
  return createHash('sha1').update(source).digest('hex').slice(0, 12);
}

/** Exact Python json.dumps(binding, ensure_ascii=False, sort_keys=True). */
export function evaluationBindingHash(id: string, sourceDir: string, language: string,
  evaluation: Omit<EvalEn, 'hits'> & { hits: { code: string; why: string; line: string }[] }): string {
  const binding = {
    codes: (evaluation.hits ?? []).map((hit) => hit.code),
    evidence: (evaluation.hits ?? []).map((hit) => hit.line),
    id, source_dir: sourceDir, source_language: language, src_hash: evaluationSourceHash(evaluation),
  };
  const array = (value: string[]) => '[' + value.map((item) => JSON.stringify(item)).join(', ') + ']';
  const source = '{' + Object.entries(binding).map(([key, value]) =>
    JSON.stringify(key) + ': ' + (Array.isArray(value) ? array(value) : JSON.stringify(value))).join(', ') + '}';
  return createHash('sha256').update(source).digest('hex');
}

export function matchingTranslation(translation: EvalTranslation | undefined, evaluation: EvalEn): EvalEn | null {
  const hits = evaluation.hits ?? [];
  if (!translation?.src_hash || !Array.isArray(translation.hits) || translation.hits.length !== hits.length
    || !hits.every((hit, index) => hit.code === translation.hits[index]?.code)
    || (translation.codes !== undefined && (!Array.isArray(translation.codes) || translation.codes.length !== hits.length
      || !hits.every((hit, index) => hit.code === translation.codes?.[index])))) return null;
  return translation.src_hash === evaluationSourceHash(evaluation) ? translation : null;
}
