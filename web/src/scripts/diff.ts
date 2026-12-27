// 行级 diff（LCS）：历史版本对比用（PPT 版 D-190、歌词维基式修改 D-329）。歌词几十行，直接算。
export function diffLines(a: string[], b: string[]): [' ' | '+' | '-', string][] {
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: [' ' | '+' | '-', string][] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push([' ', a[i]]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push(['-', a[i++]]);
    else out.push(['+', b[j++]]);
  }
  while (i < n) out.push(['-', a[i++]]);
  while (j < m) out.push(['+', b[j++]]);
  return out;
}

/** 渲染成 <span class="da|dd"> 行，放进 <pre class="diff"> */
export const diffHtml = (prev: string | null, cur: string, esc: (s: string) => string) =>
  diffLines(prev ? prev.split('\n') : [], cur.split('\n'))
    .map(([k, l]) => `<span class="d${k === '+' ? 'a' : k === '-' ? 'd' : ''}">${k} ${esc(l) || ' '}</span>`).join('\n');
