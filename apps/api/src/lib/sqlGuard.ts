/**
 * Guard-rail para SQL editavel pela UI: so permite consultas de leitura.
 * Rejeita DML/DDL silenciosamente perigosos. Nao e um parser completo, mas
 * cobre os casos praticos (a fonte tambem deve usar credencial read-only).
 */
const FORBIDDEN = [
  'insert',
  'update',
  'delete',
  'merge',
  'drop',
  'truncate',
  'alter',
  'create',
  'grant',
  'revoke',
  'call',
  'execute',
];

export function assertReadOnlySql(sql: string): void {
  const normalized = sql
    .replace(/--[^\n]*/g, ' ') // comentarios de linha
    .replace(/\/\*[\s\S]*?\*\//g, ' ') // comentarios de bloco
    .trim()
    .toLowerCase();

  if (!normalized) throw new Error('SQL vazio');

  const startsOk = normalized.startsWith('select') || normalized.startsWith('with');
  if (!startsOk) throw new Error('Apenas consultas SELECT/WITH sao permitidas');

  // bloqueia ; com segunda instrucao
  const statements = normalized.split(';').map((s) => s.trim()).filter(Boolean);
  if (statements.length > 1) throw new Error('Multiplas instrucoes nao sao permitidas');

  for (const word of FORBIDDEN) {
    const re = new RegExp(`\\b${word}\\b`, 'i');
    if (re.test(normalized)) throw new Error(`Palavra-chave proibida no SQL: ${word}`);
  }
}

/**
 * Substitui placeholders {{nome}} pelos valores de params.
 * Valores sao sanitizados de forma defensiva (catalogos/datas), pois alguns
 * conectores (ex.: nome de catalogo) nao aceitam bind nativo.
 */
export function renderSql(sqlText: string, params: Record<string, string | number>): string {
  return sqlText.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, name: string) => {
    const value = params[name];
    if (value === undefined || value === null) {
      throw new Error(`Placeholder sem valor: {{${name}}}`);
    }
    const s = String(value);
    // permite apenas chars seguros para identificadores/datas/numeros
    if (!/^[a-zA-Z0-9_.\- :]+$/.test(s)) {
      throw new Error(`Valor invalido para {{${name}}}`);
    }
    return s;
  });
}
