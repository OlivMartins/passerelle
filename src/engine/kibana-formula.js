/*
 * Formule de Lens écrite en texte → les colonnes que Lens en tire. L’export porte souvent ces colonnes, mais Kibana les
 * refait à l’ouverture d’après le texte (expandFormulaColumns) : c’est lui qui fait foi, comme ici.
 *
 *   pick_max(differences(max(octets)), 0)   →   X0 max(octets) · X1 differences(X0) · X2 calcul pick_max(X1, 0)
 */
import { fr } from '../i18n/index.js';

const OPERATORS = {
  '<': [1, 'lt'],
  '>': [1, 'gt'],
  '<=': [1, 'lte'],
  '>=': [1, 'gte'],
  '==': [1, 'eq'],
  '+': [2, 'add'],
  '-': [2, 'subtract'],
  '*': [3, 'multiply'],
  '/': [3, 'divide']
};
// Texte → arbre : nombre, { field }, ou { fn, args, named }
function parse(text) {
  const toks = [];
  const re =
    /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?![\w.])|'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|(<=|>=|==|[-+*/<>(),=])|([^\s'"()+*/<>=,]+))/gy;
  for (let m = re.exec(text); m && m[0] !== ''; m = re.exec(text)) {
    if (m[1] !== undefined) toks.push({ num: Number(m[1]) });
    else if (m[4] !== undefined) toks.push({ op: m[4] });
    else toks.push({ word: (m[2] ?? m[3] ?? m[5]).replace(/\\(.)/g, '$1'), quoted: m[5] === undefined });
  }
  let p = 0;
  const is = op => toks[p] && toks[p].op === op;
  const need = op => {
    if (!is(op)) throw new Error(fr`formule illisible : « ${op} » attendu`);
    p++;
  };
  function primary() {
    const t = toks[p++];
    if (!t) throw new Error(fr`formule illisible : texte incomplet`);
    if (t.op === '-') {
      const e = primary();
      return typeof e === 'number' ? -e : { fn: 'subtract', args: [0, e], named: {} };
    }
    if (t.op === '(') {
      const e = expr(0);
      need(')');
      return e;
    }
    if (t.num !== undefined) return t.num;
    if (t.word === undefined) throw new Error(fr`formule illisible : « ${t.op} » inattendu`);
    if (t.quoted || !is('(')) return { field: t.word };
    p++;
    const call = { fn: t.word, args: [], named: {} };
    while (toks[p] && !is(')')) {
      const name = toks[p].word;
      if (name && toks[p + 1] && toks[p + 1].op === '=') {
        const v = toks[p + 2] || {};
        call.named[name] = v.num ?? v.word;
        p += 3;
      } else call.args.push(expr(0));
      if (is(',')) p++;
    }
    need(')');
    return call;
  }
  function expr(min) {
    let l = primary();
    while (toks[p] && OPERATORS[toks[p].op] && OPERATORS[toks[p].op][0] > min) {
      const [rank, fn] = OPERATORS[toks[p++].op];
      l = { fn, args: [l, expr(rank)], named: {} };
    }
    return l;
  }
  const e = expr(0);
  if (p < toks.length) throw new Error(fr`formule illisible : texte en trop`);
  return e;
}

const METRICS = new Set(
  'average count last_value max median min percentile percentile_rank standard_deviation sum unique_count'.split(' ')
);
const ON_COLUMN = new Set(
  'counter_rate cumulative_sum differences moving_average normalize_by_unit overall_average overall_max overall_min overall_sum'.split(
    ' '
  )
);
const CONTEXT = new Set(['interval', 'now', 'time_range']);
// Colonnes d’une formule : { cols, root }, où root est la colonne qui porte son résultat
export function formulaColumns(id, column) {
  const cols = {};
  const add = c => {
    const n = Object.keys(cols).length;
    const name = `${id}X${n}`;
    cols[name] = Object.assign(
      { label: `${column.label} ${n + 1}`, customLabel: true, dataType: 'number', isBucketed: false },
      c
    );
    return name;
  };
  // Le filtre posé sur la formule entière s’ajoute à celui de chaque mesure
  const whole = column.filter && String(column.filter.query || '').trim() ? column.filter : null;
  const shared = (n, metric) => {
    const { kql, lucene, shift, reducedTimeRange } = n.named;
    const own = kql ?? lucene;
    const language = kql === undefined ? 'lucene' : 'kuery';
    const filter =
      own !== undefined && own !== ''
        ? { query: metric && whole ? `(${whole.query}) AND (${own})` : own, language }
        : metric && whole;
    const last = reducedTimeRange || (metric && column.reducedTimeRange);
    return Object.assign(
      {},
      filter ? { filter } : {},
      shift ? { timeShift: shift } : {},
      last ? { reducedTimeRange: last } : {}
    );
  };
  // Arbre de tinymath : une colonne y est citée par son nom
  const math = n => {
    if (typeof n === 'number') return n;
    if (n.field !== undefined) throw new Error(fr`formule illisible : « ${n.field} » hors d’une fonction`);
    if (METRICS.has(n.fn) || ON_COLUMN.has(n.fn) || CONTEXT.has(n.fn)) return make(n);
    return { type: 'function', name: n.fn, args: n.args.map(math) };
  };
  const make = n => {
    if (METRICS.has(n.fn)) {
      const on = n.args[0];
      const sourceField = on === undefined ? '___records___' : on.field;
      if (sourceField === undefined) throw new Error(fr`formule illisible : ${n.fn}() attend un champ`);
      const params = {};
      if (n.fn === 'percentile') params.percentile = Number(n.named.percentile ?? 95);
      if (n.fn === 'percentile_rank') params.value = Number(n.named.value ?? 0);
      const more = shared(n, true);
      // La dernière valeur d’un champ : celle du dernier document qui l’a
      if (n.fn === 'last_value' && !more.filter)
        more.filter = { query: `"${sourceField.replace(/(["\\])/g, '\\$1')}": *`, language: 'kuery' };
      return add(Object.assign({ operationType: n.fn, sourceField, params }, more));
    }
    if (ON_COLUMN.has(n.fn)) {
      const params = {};
      if (n.fn === 'moving_average') params.window = Number(n.named.window ?? 5);
      if (n.fn === 'normalize_by_unit') params.unit = n.named.unit || 's';
      return add(Object.assign({ operationType: n.fn, references: [column$(n.args[0])], params }, shared(n)));
    }
    if (CONTEXT.has(n.fn)) return add({ operationType: n.fn, references: [], params: {} });
    const ast = math(n);
    const cited = [];
    JSON.stringify(ast, (_, v) => {
      if (typeof v === 'string' && Object.hasOwn(cols, v)) cited.push(v);
      return v;
    });
    return add({ operationType: 'math', params: { tinymathAst: ast }, references: [...new Set(cited)] });
  };
  const column$ = n => {
    if (n === undefined || typeof n === 'number') throw new Error(fr`formule illisible : une mesure est attendue`);
    return make(n);
  };
  const root = column$(parse(String((column.params || {}).formula || '')));
  return { cols, root };
}
