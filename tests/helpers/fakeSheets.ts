// Planilha Google simulada (SIMULAÇÃO — não substitui teste real na Google Sheets API).
import type { SheetsClient } from '@/src/services/integrations/googleSheetsApiClient';

type Cell = string | number;

function colToNum(col: string): number {
  return col.split('').reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0);
}

export class FakeSheet {
  title = 'Planilha Teste';
  tabs = ['Movimento Diário'];
  cells = new Map<string, Cell>(); // "K5" -> valor (fórmulas começam com "=")
  calls: string[] = [];
  failWith: { status: number; message: string } | null = null;

  set(a1: string, v: Cell) {
    this.cells.set(a1, v);
  }

  lastRow(col: string): number {
    let max = 0;
    for (const k of this.cells.keys()) {
      const m = k.match(/^([A-Z]+)(\d+)$/)!;
      if (m[1] === col && this.cells.get(k) !== '' && this.cells.get(k) !== undefined) {
        max = Math.max(max, Number(m[2]));
      }
    }
    return max;
  }

  rowsWithValue(col: string, value: string): number[] {
    const rows: number[] = [];
    for (const [k, v] of this.cells) {
      const m = k.match(/^([A-Z]+)(\d+)$/)!;
      if (m[1] === col && String(v) === value) rows.push(Number(m[2]));
    }
    return rows.sort((a, b) => a - b);
  }

  /** Coluna inteira como a API devolve com majorDimension=COLUMNS (vazios intermediários = ''). */
  column(col: string): Cell[] {
    const last = this.lastRow(col);
    const out: Cell[] = [];
    for (let r = 1; r <= last; r += 1) out.push(this.cells.get(`${col}${r}`) ?? '');
    return out;
  }

  /** Linhas inteiras (range "1:5"), como values.get devolve. */
  rows(from: number, to: number): Cell[][] {
    const out: Cell[][] = [];
    for (let r = from; r <= to; r += 1) {
      const row: Cell[] = [];
      for (const [k, v] of this.cells) {
        const m = k.match(/^([A-Z]+)(\d+)$/)!;
        if (Number(m[2]) === r) row[colToNum(m[1]) - 1] = v;
      }
      out.push(Array.from(row, (v) => v ?? ''));
    }
    return out;
  }

  private checkTab(range: string): void {
    const m = range.match(/^'(.+)'!/);
    const tab = m ? m[1].replace(/''/g, "'") : '';
    if (!this.tabs.includes(tab)) {
      const err = new Error('Unable to parse range') as Error & { code: number };
      err.code = 400;
      throw err;
    }
  }

  private parse(range: string) {
    const m = range.match(/^'(.+)'!([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/);
    if (!m) throw new Error(`range inválido: ${range}`);
    const tab = m[1].replace(/''/g, "'");
    if (!this.tabs.includes(tab)) {
      const err = new Error('Unable to parse range') as Error & { code: number };
      err.code = 400;
      throw err;
    }
    return { col: m[2], row: m[3] ? Number(m[3]) : null, startRow: m[3] ? Number(m[3]) : 1 };
  }

  private guard() {
    if (this.failWith) {
      const err = new Error(this.failWith.message) as Error & { response: unknown };
      err.response = { status: this.failWith.status, data: { error: { message: this.failWith.message } } };
      throw err;
    }
  }

  client(): SheetsClient {
    const self = this;
    const values = {
      async get(p: { range: string; valueRenderOption?: string }) {
        self.guard();
        self.calls.push(`get ${p.range}`);
        const rowRange = p.range.match(/!(\d+):(\d+)$/);
        if (rowRange) {
          self.checkTab(p.range);
          return { data: { values: self.rows(Number(rowRange[1]), Number(rowRange[2])) } };
        }
        const { col, row } = self.parse(p.range);
        if (row) {
          const v = self.cells.get(`${col}${row}`);
          return { data: { values: v === undefined ? [] : [[v]] } };
        }
        const last = self.lastRow(col);
        const out: Cell[][] = [];
        for (let r = 1; r <= last; r += 1) {
          const v = self.cells.get(`${col}${r}`);
          out.push(v === undefined ? [] : [v]);
        }
        return { data: { values: out } };
      },
      async update(p: { range: string; requestBody: { values: Cell[][] } }) {
        self.guard();
        self.calls.push(`update ${p.range}`);
        const { col, row } = self.parse(p.range);
        self.cells.set(`${col}${row}`, p.requestBody.values[0][0]);
        return { data: {} };
      },
      async append(p: { range: string; requestBody: { values: Cell[][] } }) {
        self.guard();
        self.calls.push(`append ${p.range}`);
        const { col, startRow } = self.parse(p.range);
        const row = Math.max(self.lastRow(col) + 1, startRow);
        self.cells.set(`${col}${row}`, p.requestBody.values[0][0]);
        return { data: { updates: { updatedRange: `'${self.tabs[0]}'!${col}${row}` } } };
      },
      async batchGet(p: { ranges: string[]; majorDimension?: string }) {
        self.guard();
        self.calls.push(`batchGet ${p.ranges.length}`);
        return {
          data: {
            valueRanges: p.ranges.map((r) => {
              const { col, row } = self.parse(r);
              if (row === null) {
                const values = self.column(col);
                return { range: r, values: values.length ? [values] : [] };
              }
              const v = self.cells.get(`${col}${row}`);
              return { range: r, values: v === undefined ? [] : [[v]] };
            }),
          },
        };
      },
      async batchUpdate(p: { requestBody: { data: Array<{ range: string; values: Cell[][] }> } }) {
        self.guard();
        self.calls.push(`batchUpdate ${p.requestBody.data.length}`);
        for (const d of p.requestBody.data) {
          const { col, row } = self.parse(d.range);
          self.cells.set(`${col}${row}`, d.values[0][0]);
        }
        return { data: {} };
      },
    };
    return {
      spreadsheets: {
        async get() {
          self.guard();
          return { data: { properties: { title: self.title }, sheets: self.tabs.map((t) => ({ properties: { title: t } })) } };
        },
        values,
      },
    } as unknown as SheetsClient;
  }
}

export { colToNum };
