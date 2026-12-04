// Small, dependency-free syntax highlighter for diff snippets.
// Line based with carried state (block comments, multi-line strings), good enough for reading code, not a parser.
var Highlight = (() => {
  const words = s => new Set(s.split(' '));
  const JS = 'break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new of return super switch throw try typeof var void while with yield async await static get set from as';
  const TS = JS + ' interface type enum implements namespace declare abstract private protected public readonly keyof infer is satisfies override';
  const C = 'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while bool class namespace template typename public private protected virtual override new delete using try catch throw nullptr constexpr';
  const LANGS = {
    js: { kw: words(JS), line: '//', block: ['/*', '*/'], tpl: true, deco: true },
    ts: { kw: words(TS), line: '//', block: ['/*', '*/'], tpl: true, deco: true },
    py: { kw: words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case print'), line: '#', triple: true, deco: true },
    go: { kw: words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'), line: '//', block: ['/*', '*/'], tpl: true },
    rb: { kw: words('alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo rescue retry return super then undef unless until when while yield require attr_accessor attr_reader private protected'), line: '#' },
    rs: { kw: words('as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return static struct super trait type unsafe use where while Self'), line: '//', block: ['/*', '*/'] },
    jvm: { kw: words('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new package private protected public return short static super switch synchronized throw throws transient try void volatile while var val fun object when data sealed open override internal companion lateinit suspend in is'), line: '//', block: ['/*', '*/'], deco: true },
    cs: { kw: words('abstract as base bool break byte case catch char class const continue decimal default delegate do double else enum event explicit extern finally fixed float for foreach if implicit in int interface internal is lock long namespace new object operator out override params private protected public readonly ref return sealed short static string struct switch throw try typeof uint ulong unsafe using var virtual void volatile while async await record init get set'), line: '//', block: ['/*', '*/'] },
    swift: { kw: words('associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol public static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch is rethrows throw throws try async await some any'), line: '//', block: ['/*', '*/'], deco: true },
    c: { kw: words(C), line: '//', block: ['/*', '*/'], pre: true },
    php: { kw: words('abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while yield'), line: '//', block: ['/*', '*/'], hash: true },
    dart: { kw: words('abstract as assert async await break case catch class const continue default do dynamic else enum export extends extension external factory final finally for get if implements import in is late library mixin new on operator part required rethrow return set static super switch sync throw try typedef var void while with yield'), line: '//', block: ['/*', '*/'], deco: true },
    ex: { kw: words('def defp defmodule defstruct defmacro do end fn if else unless case cond with when import alias require use raise rescue try catch after receive quote unquote'), line: '#' },
    lua: { kw: words('and break do else elseif end for function goto if in local not or repeat return then until while'), line: '--', block: ['--[[', ']]'] },
    sh: { kw: words('if then else elif fi for while until in do done case esac function return local export readonly declare set unset shift exit source alias echo'), line: '#', vars: true },
    sql: { kw: words('select from where and or not insert into values update set delete create table alter drop index on join left right inner outer full cross group by order having limit offset as distinct union all exists in is null like between case when then else end primary key foreign references default unique check constraint view returning with begin commit rollback transaction grant revoke if'), line: '--', block: ['/*', '*/'], ci: true },
    css: { kw: words('important media import supports keyframes font-face from to'), block: ['/*', '*/'], css: true },
    yaml: { kw: words(''), line: '#', yaml: true },
    toml: { kw: words(''), line: '#', yaml: true },
    json: { kw: words(''), json: true },
    html: { kw: words(''), block: ['<!--', '-->'], html: true },
    make: { kw: words('ifeq ifneq ifdef ifndef else endif include define endef export override'), line: '#', vars: true, make: true },
    docker: { kw: words('FROM RUN CMD LABEL EXPOSE ENV ADD COPY ENTRYPOINT VOLUME USER WORKDIR ARG ONBUILD STOPSIGNAL HEALTHCHECK SHELL AS'), line: '#', vars: true },
    gql: { kw: words('query mutation subscription fragment on type input enum interface union scalar schema extend implements directive'), line: '#' },
    proto: { kw: words('syntax package import option message enum service rpc returns repeated optional required oneof map reserved stream'), line: '//', block: ['/*', '*/'] },
  };
  const EXT = {
    js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'ts', tsx: 'ts', mts: 'ts', cts: 'ts', vue: 'ts', svelte: 'ts', astro: 'ts',
    py: 'py', pyi: 'py', go: 'go', rb: 'rb', rake: 'rb', rs: 'rs', java: 'jvm', kt: 'jvm', kts: 'jvm', scala: 'jvm', groovy: 'jvm', gradle: 'jvm',
    cs: 'cs', swift: 'swift', m: 'c', mm: 'c', h: 'c', hpp: 'c', hh: 'c', c: 'c', cc: 'c', cpp: 'c', cxx: 'c',
    php: 'php', dart: 'dart', ex: 'ex', exs: 'ex', lua: 'lua', sql: 'sql', graphql: 'gql', gql: 'gql', proto: 'proto',
    sh: 'sh', bash: 'sh', zsh: 'sh', fish: 'sh', command: 'sh', env: 'sh',
    css: 'css', scss: 'css', sass: 'css', less: 'css', yml: 'yaml', yaml: 'yaml', toml: 'toml', ini: 'toml', cfg: 'toml', conf: 'toml',
    json: 'json', jsonc: 'json', json5: 'json', html: 'html', htm: 'html', xml: 'html', svg: 'html', erb: 'html', hbs: 'html', jinja: 'html', j2: 'html'
  };
  function langFor(path) {
    const base = String(path || '').split('/').pop(), low = base.toLowerCase();
    if (low === 'makefile' || low.endsWith('.mk')) return 'make';
    if (low === 'dockerfile' || low.startsWith('dockerfile.') || low.endsWith('.dockerfile')) return 'docker';
    if (low === 'gemfile' || low === 'rakefile' || low === 'podfile') return 'rb';
    if (low.startsWith('.env')) return 'sh';
    const ext = low.includes('.') ? low.split('.').pop() : '';
    return EXT[ext] || '';
  }
  const CONSTS = words('true false null undefined None True False nil NaN Infinity self this super');
  const NUM = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?[a-zA-Z]{0,2})/;
  const ID = /^[A-Za-z_$][\w$]*[?!]?/;

  // returns [[class, text], ...] and the state for the next line
  function line(src, lang, state) {
    const L = LANGS[lang]; if (!L) return { toks: [['', src]], state: null };
    if (src.length > 4000) return { toks: [['', src]], state }; // minified/JSON lines: tokenizing is quadratic in line length
    const out = []; let i = 0, plain = '';
    let lastId = '', sinceId = '';
    const push = (cls, t) => { if (!t) return; sinceId += t; if (!cls) { plain += t; return; } if (plain) { out.push(['', plain]); plain = ''; } out.push([cls, t]); };
    const n = src.length;
    // finish what the previous line left open
    if (state) {
      const end = state.end, j = src.indexOf(end, 0);
      if (j < 0) { push(state.cls, src); return { toks: flush(), state }; }
      push(state.cls, src.slice(0, j + end.length)); i = j + end.length;
    }
    function flush() { if (plain) out.push(['', plain]); plain = ''; return out; }
    const prevWord = () => /^\s*$/.test(sinceId) ? lastId : '';
    let lineStart = true;
    while (i < n) {
      const c = src[i], rest = src.slice(i);
      if (lineStart && /\S/.test(c)) {
        lineStart = false;
        if (L.pre && c === '#') { push('tk-kw', rest); i = n; break; }
        if (L.yaml) {
          const m = /^(-\s+)?([\w.\-"' ]+?)(\s*[:=])(?=\s|$)/.exec(rest) || /^(\[\[?)([^\]]+)(\]\]?)/.exec(rest);
          if (m) { push('', m[1] || ''); push(m[1] && m[1].startsWith('[') ? 'tk-type' : 'tk-prop', m[2]); push('', m[3]); i += m[0].length; continue; }
        }
        if (L.make) { const m = /^([\w.\-/ %$()]+?)(::?)(?!=)/.exec(rest); if (m && !/^\t/.test(src)) { push('tk-fn', m[1]); push('', m[2]); i += m[0].length; continue; } }
        if (lang === 'docker') { const m = /^[A-Za-z]+/.exec(rest); if (m && L.kw.has(m[0].toUpperCase())) { push('tk-kw', m[0]); i += m[0].length; continue; } }
      }
      // comments
      if (L.block && rest.startsWith(L.block[0])) {
        const j = src.indexOf(L.block[1], i + L.block[0].length);
        if (j < 0) { push('tk-com', rest); return { toks: flush(), state: { end: L.block[1], cls: 'tk-com' } }; }
        push('tk-com', src.slice(i, j + L.block[1].length)); i = j + L.block[1].length; continue;
      }
      if ((L.line && rest.startsWith(L.line) && !(L.line === '#' && lang === 'sh' && /\$\{?$/.test(plain))) || (L.hash && c === '#')) {
        if (L.line === '//' && src[i - 1] === ':') { push('', c); i++; continue; } // URLs inside code
        push('tk-com', rest); i = n; break;
      }
      // strings
      if (L.triple && (rest.startsWith('"""') || rest.startsWith("'''"))) {
        const q = rest.slice(0, 3), j = src.indexOf(q, i + 3);
        if (j < 0) { push('tk-str', rest); return { toks: flush(), state: { end: q, cls: 'tk-str' } }; }
        push('tk-str', src.slice(i, j + 3)); i = j + 3; continue;
      }
      if (c === '"' || c === "'" || (c === '`' && (L.tpl || lang === 'sh' || lang === 'sql' || lang === 'make'))) {
        if (c === "'" && (lang === 'rs' || lang === 'swift') && /^'[a-z_]\w*\b(?!')/.test(rest)) { const m = /^'[a-z_]\w*/.exec(rest); push('tk-kw', m[0]); i += m[0].length; continue; }
        let j = i + 1;
        while (j < n && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
        if (j >= n && c === '`' && L.tpl) { push('tk-str', rest); return { toks: flush(), state: { end: '`', cls: 'tk-str' } }; }
        const t = src.slice(i, Math.min(n, j + 1));
        push(L.json && /^\s*:/.test(src.slice(j + 1)) ? 'tk-prop' : 'tk-str', t); i += t.length; continue;
      }
      if (L.html && c === '<') {
        const m = /^<\/?[A-Za-z][\w:.-]*/.exec(rest);
        if (m) { push('', '<' + (m[0][1] === '/' ? '/' : '')); push('tk-tag', m[0].replace(/^<\/?/, '')); i += m[0].length; continue; }
      }
      if (L.html) { const m = /^([A-Za-z_:@][\w:.-]*)(=)/.exec(rest); if (m && /[\s"']$/.test(plain || ' ')) { push('tk-attr', m[1]); push('', '='); i += m[0].length; continue; } }
      if (L.vars && c === '$') {
        const m = /^\$(?:\{[^}]*\}|\([^)]*\)|[\w@#?*!$-]+)/.exec(rest);
        if (m) { push('tk-var', m[0]); i += m[0].length; continue; }
      }
      if (L.deco && c === '@') { const m = /^@[\w.]+/.exec(rest); if (m) { push('tk-deco', m[0]); i += m[0].length; continue; } }
      if (L.css) {
        const m = /^([a-z-]+)(\s*:)(?!:)/.exec(rest);
        if (m && /[{;\s]$|^$/.test(plain)) { push('tk-prop', m[1]); push('', m[2]); i += m[0].length; continue; }
        const v = /^(?:#[0-9a-fA-F]{3,8}\b|-?\d*\.?\d+(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?)/.exec(rest);
        if (v && !/[\w-]$/.test(plain)) { push('tk-num', v[0]); i += v[0].length; continue; }
        if (c === '.' || c === '#' || c === ':') { const s = /^[.#:]{1,2}[\w-]+/.exec(rest); if (s && !/\d/.test(s[0][1])) { push('tk-attr', s[0]); i += s[0].length; continue; } }
      }
      if (/[0-9]/.test(c) && !/[\w$]$/.test(plain)) { const m = NUM.exec(rest); if (m) { push('tk-num', m[0]); i += m[0].length; continue; } }
      if (/[A-Za-z_$]/.test(c)) {
        const m = ID.exec(rest), w = m[0], after = src.slice(i + w.length);
        const key = L.ci ? w.toLowerCase() : w;
        const dot = /\.\s*$/.test(plain) || /->$/.test(plain);
        if (!dot && L.kw.has(key)) push('tk-kw', w);
        else if (!dot && CONSTS.has(w)) push('tk-const', w);
        else if (/^(class|interface|type|struct|enum|trait|impl|extends|implements|new|record|object)$/.test(prevWord())) push('tk-type', w);
        else if (/^\s*\(/.test(after) || /^(def|func|fn|function|fun)$/.test(prevWord())) push('tk-fn', w);
        else if (/^[A-Z][a-z0-9]\w*$/.test(w) && lang !== 'sql' && lang !== 'docker') push('tk-type', w);
        else if (/^[A-Z][A-Z0-9_]{2,}$/.test(w)) push('tk-const', w);
        else push('', w);
        lastId = w; sinceId = '';
        i += w.length; continue;
      }
      push('', c); i++;
    }
    return { toks: flush(), state: null };
  }
  // highlight a run of consecutive lines; returns one token list per line
  function lines(srcs, path) {
    const lang = langFor(path); let state = null;
    return srcs.map(s => { const r = line(s, lang, state); state = r.state; return r.toks; });
  }
  function render(toks, doc = document) {
    const frag = doc.createDocumentFragment();
    for (const [cls, t] of toks) {
      if (!cls) { frag.append(t); continue; }
      const s = doc.createElement('span'); s.className = cls; s.textContent = t; frag.append(s);
    }
    return frag;
  }
  return { langFor, lines, line, render };
})();
