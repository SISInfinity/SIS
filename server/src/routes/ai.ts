import { Router } from 'express';
import OpenAI from 'openai';
import { MODULES, MODULE_MAP, TODAY } from '../../../src/app/core/registry';
import { iso } from '../../../src/app/core/sample-data';
import { config } from '../config';
import type { Db } from '../db';
import { HttpError, badRequest } from '../errors';

/** What the AI panel displays. Links open a page, optionally filtered by status. */
interface Answer {
  text: string;
  metrics: { label: string; value: string }[];
  bullets: string[];
  links: { label: string; route: string[]; query?: Record<string, string> }[];
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['text', 'metrics', 'bullets', 'links'],
  properties: {
    text: { type: 'string', description: 'The answer in one to three short sentences.' },
    metrics: { type: 'array', maxItems: 4, items: { type: 'object', additionalProperties: false, required: ['label', 'value'], properties: { label: { type: 'string' }, value: { type: 'string' } } } },
    bullets: { type: 'array', maxItems: 5, items: { type: 'string' } },
    links: {
      type: 'array', maxItems: 3,
      items: {
        type: 'object', additionalProperties: false, required: ['label', 'moduleId', 'pageId', 'status'],
        properties: { label: { type: 'string' }, moduleId: { type: 'string' }, pageId: { type: 'string' }, status: { type: 'string', description: 'Status to filter the list by, or empty.' } },
      },
    },
  },
} as const;

const SYSTEM = `You are Infinity AI, the assistant inside SIS Infinity, an ERP used by SIS Gulf Trading LLC (company AE01) in the UAE.
Answer only from the DATA provided with each question. Never invent figures; if the data doesn't cover the question, say what is missing.
Money is in AED; write amounts like "AED 1.2M" or "AED 45,300". Keep the text to one to three short sentences and put figures in metrics.
Add links only to pages listed in DATA (use their moduleId and pageId), with a status filter when it helps.
Refer to the product only as SIS Infinity or Infinity, and never name other ERP products or vendors.`;

/** Figures for the model to answer from: per page, records by status with money totals. */
async function gatherData(db: Db, moduleId: string | undefined, question: string) {
  const mods = moduleId && MODULE_MAP.has(moduleId) ? [MODULE_MAP.get(moduleId)!] : MODULES;
  const pages = mods.flatMap((m) => m.pages.map((p) => ({ m, p, money: p.columns.filter((c) => c.type === 'money').slice(0, 2).map((c) => c.key) })));
  // One query per page keeps money columns specific to each page; keys come from the registry, not the request.
  const summaries = await Promise.all(pages.map(async ({ m, p, money }) => {
    const sums = money.map((k) => `round(sum(NULLIF(data ->> '${k}', '')::numeric), 2) AS "${k}"`).join(', ');
    const { rows } = await db.query(
      `SELECT coalesce(status, '') AS status, count(*)::int AS count${sums ? ', ' + sums : ''} FROM record WHERE module_id = $1 AND page_id = $2 GROUP BY status ORDER BY count DESC`, [m.id, p.id]);
    return { moduleId: m.id, module: m.name, pageId: p.id, page: p.name, menu: p.group, byStatus: rows };
  }));
  // Records the question names by number, e.g. "VINV-001167" or "P-010010".
  const numbers = [...new Set(question.toUpperCase().match(/\b[A-Z]{1,6}-\d{3,}\b/g) ?? [])].slice(0, 5);
  const named = numbers.length
    ? (await db.query('SELECT module_id AS "moduleId", page_id AS "pageId", record_id AS id, data FROM record WHERE record_id = ANY($1) LIMIT 5', [numbers])).rows
    : [];
  return { today: iso(TODAY), scope: moduleId ? mods[0].name : 'All modules', pages: summaries.filter((s) => s.byStatus.length), records: named };
}

function toAnswer(raw: unknown): Answer {
  const a = raw as { text?: string; metrics?: Answer['metrics']; bullets?: string[]; links?: { label: string; moduleId: string; pageId: string; status?: string }[] };
  return {
    text: String(a.text ?? '').trim() || 'I could not find an answer in the data.',
    metrics: (a.metrics ?? []).slice(0, 4).map((m) => ({ label: String(m.label), value: String(m.value) })),
    bullets: (a.bullets ?? []).slice(0, 5).map(String),
    // Keep only links to pages that exist.
    links: (a.links ?? []).filter((l) => MODULE_MAP.get(l.moduleId)?.pages.some((p) => p.id === l.pageId)).slice(0, 3)
      .map((l) => ({ label: String(l.label), route: ['/m', l.moduleId, l.pageId], ...(l.status ? { query: { status: l.status } } : {}) })),
  };
}

/** A few requests per minute per person keeps costs predictable. */
const recent = new Map<string, number[]>();
function rateLimit(userId: string, perMinute = 20) {
  const now = Date.now();
  const hits = (recent.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (hits.length >= perMinute) throw new HttpError(429, 'Too many questions in a minute. Wait a moment and try again.');
  hits.push(now);
  recent.set(userId, hits);
}

export function aiRoutes(db: Db) {
  const r = Router();
  let client: OpenAI | null = null;

  r.get('/ai/status', (_req, res) => { res.json({ enabled: !!config.openai.apiKey, model: config.openai.apiKey ? config.openai.model : null }); });

  /**
   * Body: { question, moduleId?, history?: [{ role: 'user' | 'assistant', content }] }
   * 200 { text, metrics, bullets, links }
   */
  r.post('/ai/ask', async (req, res) => {
    if (!config.openai.apiKey) throw new HttpError(503, "Infinity AI isn't set up yet. Add OPENAI_API_KEY to the server's .env file.");
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) throw badRequest('Ask a question.');
    if (question.length > 2000) throw badRequest('Keep the question under 2,000 characters.');
    const moduleId = typeof req.body?.moduleId === 'string' ? req.body.moduleId : undefined;
    const history = (Array.isArray(req.body?.history) ? req.body.history : [])
      .filter((m: { role?: string; content?: unknown }) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-6).map((m: { role: 'user' | 'assistant'; content: string }) => ({ role: m.role, content: m.content.slice(0, 2000) }));
    rateLimit(req.user!.id);

    const data = await gatherData(db, moduleId, question);
    client ??= new OpenAI({ apiKey: config.openai.apiKey, baseURL: config.openai.baseURL });
    let ok = false; let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
    let answer: Answer | null = null; let failure: HttpError | null = null;
    try {
      const out = await client.chat.completions.create({
        model: config.openai.model,
        messages: [
          { role: 'system', content: SYSTEM },
          ...history,
          { role: 'user', content: `DATA:\n${JSON.stringify(data)}\n\nQUESTION: ${question}` },
        ],
        response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: SCHEMA } },
      });
      usage = out.usage ?? undefined;
      answer = toAnswer(JSON.parse(out.choices[0]?.message?.content ?? '{}'));
      ok = true;
    } catch (e) {
      const status = (e as { status?: number }).status;
      console.error('OpenAI request failed:', status ?? '', (e as Error).message);
      failure = new HttpError(502, status === 401 ? "Infinity AI couldn't sign in to OpenAI. Check OPENAI_API_KEY." : status === 429 ? 'Infinity AI is busy right now. Try again in a minute.' : "Infinity AI couldn't answer right now. Try again.");
    }
    // Record usage (tokens, not the question) before replying.
    await db.query('INSERT INTO ai_request (user_id, model, module_id, prompt_tokens, completion_tokens, ok) VALUES ($1, $2, $3, $4, $5, $6)',
      [req.user!.id, config.openai.model, moduleId ?? null, usage?.prompt_tokens ?? null, usage?.completion_tokens ?? null, ok]).catch(() => undefined);
    if (failure) throw failure;
    res.json(answer);
  });

  return r;
}
